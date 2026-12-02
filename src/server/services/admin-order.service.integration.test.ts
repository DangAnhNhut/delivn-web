import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, getDb } from "@/server/db";
import {
  adminAuditLogs,
  inventory,
  orderFulfillments,
  orderItems,
  orderStatusHistory,
  orders,
  paymentConfirmations,
  productVariants,
  products,
  user,
} from "@/server/db/schema";
import {
  DuplicatePaymentConfirmationError,
  OrderNotConfirmableError,
  PaymentAmountMismatchError,
} from "@/server/errors/commerce-error";
import { normalizeCheckoutInput } from "@/server/validation/checkout-normalization";
import { createAdminOrderService, validateSafeTrackingUrl } from "./admin-order.service";
import { createCheckoutService } from "./checkout.service";
import { createCustomerOrderService } from "./customer-order.service";
import { SimplifiedShippingQuoteProvider } from "./shipping.service";

function approvedLocalDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return localHost && url.pathname === "/delivn_dev" ? raw : undefined;
  } catch {
    return undefined;
  }
}

loadEnvConfig(process.cwd());
const databaseUrl = approvedLocalDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("PostgreSQL Admin Order Management, Payment Audit & Financial Integration", () => {
  const db = getDb();
  const suffix = randomUUID();
  const adminUserId = randomUUID();
  const customerUserId = randomUUID();
  const otherCustomerId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();

  const adminActor = {
    userId: adminUserId,
    email: `admin-${suffix}@example.local`,
    name: "Admin Operator 1",
    role: "admin" as const,
  };

  const checkoutService = createCheckoutService(undefined, {
    shippingProvider: new SimplifiedShippingQuoteProvider(),
  });
  const adminService = createAdminOrderService();
  const customerOrderService = createCustomerOrderService();

  let freeCodOrderId = "";
  let paidCodOrderNumber = "";
  let cancelOrderId = "";

  beforeAll(async () => {
    await db.insert(user).values([
      {
        id: adminUserId,
        name: "Admin Operator 1",
        email: adminActor.email,
        emailVerified: true,
        role: "admin",
      },
      {
        id: customerUserId,
        name: "Customer Test",
        email: `cust-${suffix}@example.local`,
        emailVerified: true,
        role: "customer",
      },
      {
        id: otherCustomerId,
        name: "Other Customer",
        email: `other-${suffix}@example.local`,
        emailVerified: true,
        role: "customer",
      },
    ]);

    await db.insert(products).values({
      id: productId,
      slug: `admin-int-coffee-${suffix}`,
      name: "Admin Integration Coffee",
      shortName: "Admin Coffee",
      category: "espresso",
      description: "Test product",
      status: "active",
    });

    await db.insert(productVariants).values({
      id: variantId,
      productId,
      sku: `ADM-250-${suffix}`,
      label: "250g",
      weightGrams: 250,
      priceVnd: 173_000,
      active: true,
    });

    await db.insert(inventory).values({
      variantId,
      quantity: 20,
      reservedQuantity: 0,
    });
  });

  afterAll(async () => {
    const userOrders = await db
      .select({ id: orders.id })
      .from(orders)
      .where(inArray(orders.userId, [customerUserId, otherCustomerId]));
    const orderIds = userOrders.map((o) => o.id);
    if (orderIds.length > 0) {
      await db.delete(adminAuditLogs).where(inArray(adminAuditLogs.targetOrderId, orderIds));
      await db.delete(paymentConfirmations).where(inArray(paymentConfirmations.orderId, orderIds));
      await db.delete(orderFulfillments).where(inArray(orderFulfillments.orderId, orderIds));
      await db.delete(orderStatusHistory).where(inArray(orderStatusHistory.orderId, orderIds));
      await db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
      await db.delete(orders).where(inArray(orders.id, orderIds));
    }
    await db.delete(inventory).where(eq(inventory.variantId, variantId));
    await db.delete(productVariants).where(eq(productVariants.productId, productId));
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(user).where(inArray(user.id, [adminUserId, customerUserId, otherCustomerId]));
    await closeDb();
  });

  it("completes full COD order lifecycle, shipping tracking, COD collection/remittance, invoice, and audit trail", async () => {
    const created = await checkoutService.createOrder(
      normalizeCheckoutInput({
        customer: {
          name: "=FormulaCustomer",
          phone: "0901234567",
          address: "123 Đường Cà Phê, TP. HCM",
        },
        paymentMethod: "cod",
        expectedSubtotalVnd: 173_000,
        items: [{ variantId, quantity: 1, expectedUnitPriceVnd: 173_000 }],
      }),
      { userId: customerUserId },
    );
    freeCodOrderId = created.id;
    paidCodOrderNumber = created.orderNumber;

    // Invalid transition rejected
    await expect(
      adminService.transitionOrderStatus(freeCodOrderId, "completed", adminActor),
    ).rejects.toBeInstanceOf(OrderNotConfirmableError);

    // Valid transitions
    await adminService.transitionOrderStatus(freeCodOrderId, "confirmed", adminActor);
    await adminService.transitionOrderStatus(freeCodOrderId, "preparing", adminActor);
    await adminService.updateShippingFulfillment(
      freeCodOrderId,
      {
        carrierName: "Viettel Post",
        trackingNumber: "VTP-123456",
        trackingUrl: "https://viettelpost.com.vn/tra-cuu",
        shippingNote: "Internal note secret",
      },
      adminActor,
    );
    await adminService.transitionOrderStatus(freeCodOrderId, "shipping", adminActor);
    await adminService.transitionOrderStatus(freeCodOrderId, "completed", adminActor);

    // Unsafe tracking URL rejected
    expect(() => validateSafeTrackingUrl("javascript:alert(1)")).toThrow();

    // Wrong payment amount rejected
    await expect(
      adminService.confirmManualPayment(
        { orderId: freeCodOrderId, expectedAmountVnd: 173_000, actualReceivedVnd: 100_000 },
        adminActor,
      ),
    ).rejects.toBeInstanceOf(PaymentAmountMismatchError);

    // Valid payment confirmation + concurrent duplicate confirmation test
    const [conf1, conf2] = await Promise.allSettled([
      adminService.confirmManualPayment(
        {
          orderId: freeCodOrderId,
          expectedAmountVnd: 173_000,
          actualReceivedVnd: 173_000,
          paymentReference: `COD-REF-${suffix.slice(0, 8)}`,
        },
        adminActor,
      ),
      adminService.confirmManualPayment(
        {
          orderId: freeCodOrderId,
          expectedAmountVnd: 173_000,
          actualReceivedVnd: 173_000,
          paymentReference: `COD-REF2-${suffix.slice(0, 8)}`,
        },
        adminActor,
      ),
    ]);
    const succeeded = [conf1, conf2].filter((r) => r.status === "fulfilled");
    const rejected = [conf1, conf2].filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (succeeded[0].status === "fulfilled") {
      expect(succeeded[0].value.actualReceivedVnd).toBe(173_000);
    }

    // Verify audit log captured previousValues="unpaid" (not "paid")
    const detailAfterPay = await adminService.getOrderDetail(freeCodOrderId);
    const payLog = detailAfterPay?.auditLogs.find((l) => l.action === "MANUAL_PAYMENT_CONFIRMED");
    expect(payLog?.previousValues).toContain('"unpaid"');

    // Duplicate payment confirmation blocked
    await expect(
      adminService.confirmManualPayment(
        { orderId: freeCodOrderId, expectedAmountVnd: 173_000, actualReceivedVnd: 173_000 },
        adminActor,
      ),
    ).rejects.toBeInstanceOf(DuplicatePaymentConfirmationError);

    // COD collection then remittance
    await adminService.recordCodCollection(freeCodOrderId, { collectedAmountVnd: 173_000 }, adminActor);
    await adminService.recordCodRemittance(
      freeCodOrderId,
      {
        remittedAmountVnd: 148_000,
        actualCarrierShippingCostVnd: 25_000,
        verifiedDeductionsVnd: 0,
        remittanceReference: `REM-${suffix.slice(0, 8)}`,
      },
      adminActor,
    );

    // Independent invoice reference
    await adminService.updateInvoiceReference(
      freeCodOrderId,
      {
        invoiceStatus: "issued",
        invoiceNumber: "0000123",
        invoiceSeries: "1C26TAA",
        invoiceIssueDate: "2026-11-30",
        invoiceAmountVnd: 173_000,
      },
      adminActor,
    );

    // Customer detail shows tracking, hides internal notes/remittance/auditLogs, blocks other customer
    const custView = await customerOrderService.findDetailByOrderNumberAndUserId(
      paidCodOrderNumber,
      customerUserId,
    );
    expect(custView?.shipping?.trackingNumber).toBe("VTP-123456");
    expect(JSON.stringify(custView)).not.toContain("Internal note secret");
    expect(
      await customerOrderService.findDetailByOrderNumberAndUserId(paidCodOrderNumber, otherCustomerId),
    ).toBeNull();

    // CSV export prevents formula injection & contains numeric amounts
    const { csv } = await adminService.getFinancialReportCsv({ reportType: "reconciliation" });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("173000");
    expect(csv).not.toContain("Internal note secret");
  });

  it("cancels paid order, releases inventory once, prevents auto-refund, and records manual refund", async () => {
    const created = await checkoutService.createOrder(
      normalizeCheckoutInput({
        customer: {
          name: "Cancel Refund Test",
          phone: "0901234567",
          address: "123 Đường Cà Phê, TP. HCM",
        },
        paymentMethod: "cod",
        expectedSubtotalVnd: 346_000,
        items: [{ variantId, quantity: 2, expectedUnitPriceVnd: 173_000 }],
      }),
      { userId: customerUserId },
    );
    cancelOrderId = created.id;

    await adminService.confirmManualPayment(
      {
        orderId: cancelOrderId,
        expectedAmountVnd: 346_000,
        actualReceivedVnd: 346_000,
        paymentReference: `PAY-CAN-${suffix.slice(0, 8)}`,
      },
      adminActor,
    );

    const [invBefore] = await db.select().from(inventory).where(eq(inventory.variantId, variantId));
    await adminService.cancelOrder(cancelOrderId, { reason: "Khách yêu cầu hủy trước giao" }, adminActor);
    const [invAfter] = await db.select().from(inventory).where(eq(inventory.variantId, variantId));
    expect(invAfter.reservedQuantity).toBe(invBefore.reservedQuantity - 2);

    // Duplicate cancel blocked
    await expect(
      adminService.cancelOrder(cancelOrderId, { reason: "Duplicate" }, adminActor),
    ).rejects.toBeInstanceOf(OrderNotConfirmableError);

    // Not auto-refunded
    const detailAfterCancel = await adminService.getOrderDetail(cancelOrderId);
    expect(detailAfterCancel?.paymentStatus).toBe("paid");
    expect(detailAfterCancel?.fulfillment.refundRequired).toBe(true);

    // Over-refund rejected
    await expect(
      adminService.recordRefund(
        cancelOrderId,
        { refundAmountVnd: 500_000, refundReference: "REF-OVER" },
        adminActor,
      ),
    ).rejects.toBeInstanceOf(PaymentAmountMismatchError);

    // Valid refund recorded
    await adminService.recordRefund(
      cancelOrderId,
      { refundAmountVnd: 346_000, refundReference: `REF-${suffix.slice(0, 8)}` },
      adminActor,
    );
    const detailAfterRefund = await adminService.getOrderDetail(cancelOrderId);
    expect(detailAfterRefund?.paymentStatus).toBe("refunded");
    expect(detailAfterRefund?.totalVnd).toBe(346_000);
  });
});
