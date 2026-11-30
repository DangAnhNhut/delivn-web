import { describe, expect, it, vi } from "vitest";

import {
  DuplicatePaymentConfirmationError,
  OrderNotConfirmableError,
  PaymentAmountMismatchError,
  UnauthorizedPaymentConfirmationError,
} from "@/server/errors/commerce-error";
import {
  createManualPaymentService,
  type ManualPaymentOrderRow,
} from "./manual-payment.service";

function createHarness(order: ManualPaymentOrderRow | null) {
  const markOrderPaid = vi.fn();
  const service = createManualPaymentService({
    withTransaction: async (work) => work({}),
    lockOrderForPaymentUpdate: async () => order,
    markOrderPaid,
    now: () => new Date("2026-11-30T05:00:00.000Z"),
  });
  return { service, markOrderPaid };
}

describe("manual payment confirmation service", () => {
  const baseOrder: ManualPaymentOrderRow = {
    id: "00000000-0000-4000-8000-000000000001",
    orderNumber: "DLV-20261130-000001",
    paymentMethod: "bank_transfer",
    paymentStatus: "pending",
    orderStatus: "pending",
    totalVnd: 1_046_000,
  };

  it("rejects unauthorized customer actors", async () => {
    const { service, markOrderPaid } = createHarness(baseOrder);
    await expect(
      service.confirmPayment(
        {
          orderId: baseOrder.id,
          expectedAmountVnd: 1_046_000,
          actualReceivedVnd: 1_046_000,
        },
        { userId: "cust-1", role: "customer" },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedPaymentConfirmationError);
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it("prevents duplicate confirmation when order is already paid", async () => {
    const { service, markOrderPaid } = createHarness({
      ...baseOrder,
      paymentStatus: "paid",
    });
    await expect(
      service.confirmPayment(
        {
          orderId: baseOrder.id,
          expectedAmountVnd: 1_046_000,
          actualReceivedVnd: 1_046_000,
        },
        { userId: "admin-1", role: "admin" },
      ),
    ).rejects.toBeInstanceOf(DuplicatePaymentConfirmationError);
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it("rejects underpaid or overpaid amounts without altering order total", async () => {
    const { service, markOrderPaid } = createHarness(baseOrder);
    await expect(
      service.confirmPayment(
        {
          orderId: baseOrder.id,
          expectedAmountVnd: 1_046_000,
          actualReceivedVnd: 1_000_000,
        },
        { userId: "admin-1", role: "admin" },
      ),
    ).rejects.toBeInstanceOf(PaymentAmountMismatchError);
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it("rejects cancelled or refunded orders", async () => {
    const { service, markOrderPaid } = createHarness({
      ...baseOrder,
      orderStatus: "cancelled",
    });
    await expect(
      service.confirmPayment(
        {
          orderId: baseOrder.id,
          expectedAmountVnd: 1_046_000,
          actualReceivedVnd: 1_046_000,
        },
        { userId: "admin-1", role: "admin" },
      ),
    ).rejects.toBeInstanceOf(OrderNotConfirmableError);
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it("confirms valid exact-amount payment and returns full audit record", async () => {
    const { service, markOrderPaid } = createHarness(baseOrder);
    const record = await service.confirmPayment(
      {
        orderId: baseOrder.id,
        expectedAmountVnd: 1_046_000,
        actualReceivedVnd: 1_046_000,
        paymentReference: "FT26334000123",
        note: "Verified on company bank statement",
      },
      { userId: "admin-1", role: "admin" },
    );

    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    expect(record).toEqual({
      orderId: baseOrder.id,
      orderNumber: "DLV-20261130-000001",
      paymentMethod: "bank_transfer",
      expectedAmountVnd: 1_046_000,
      actualReceivedVnd: 1_046_000,
      paymentReference: "FT26334000123",
      confirmedAt: "2026-11-30T05:00:00.000Z",
      confirmedByUserId: "admin-1",
      note: "Verified on company bank statement",
    });
  });
});

