import type {
  ManualPaymentActor,
  ManualPaymentConfirmationInput,
  ManualPaymentConfirmationRecord,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from "@/contracts";
import {
  CheckoutValidationError,
  DuplicatePaymentConfirmationError,
  OrderNotConfirmableError,
  PaymentAmountMismatchError,
  UnauthorizedPaymentConfirmationError,
} from "@/server/errors/commerce-error";

export type ManualPaymentOrderRow = {
  id: string;
  orderNumber: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  totalVnd: number;
};

export type ManualPaymentDependencies<TTransaction> = {
  withTransaction: <T>(work: (tx: TTransaction) => Promise<T>) => Promise<T>;
  lockOrderForPaymentUpdate: (
    tx: TTransaction,
    orderId: string,
  ) => Promise<ManualPaymentOrderRow | null>;
  markOrderPaid: (
    tx: TTransaction,
    params: {
      orderId: string;
      confirmedAt: Date;
    },
  ) => Promise<void>;
  now?: () => Date;
};

export function createManualPaymentService<TTransaction>(
  deps: ManualPaymentDependencies<TTransaction>,
) {
  return {
    async confirmPayment(
      input: ManualPaymentConfirmationInput,
      actor: ManualPaymentActor,
    ): Promise<ManualPaymentConfirmationRecord> {
      if (actor.role !== "admin" || !actor.userId.trim()) {
        throw new UnauthorizedPaymentConfirmationError();
      }

      if (
        !Number.isInteger(input.expectedAmountVnd) ||
        input.expectedAmountVnd < 0 ||
        !Number.isInteger(input.actualReceivedVnd) ||
        input.actualReceivedVnd < 0
      ) {
        throw new CheckoutValidationError("Invalid payment confirmation amounts.");
      }

      const confirmedAt = (deps.now ?? (() => new Date()))();

      return deps.withTransaction(async (tx) => {
        const order = await deps.lockOrderForPaymentUpdate(tx, input.orderId);
        if (!order) {
          throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");
        }

        if (order.paymentStatus === "paid") {
          throw new DuplicatePaymentConfirmationError();
        }

        if (order.orderStatus === "cancelled" || order.paymentStatus === "refunded") {
          throw new OrderNotConfirmableError(
            "Không thể xác nhận thanh toán cho đơn hàng đã hủy hoặc đã hoàn tiền.",
          );
        }

        if (input.expectedAmountVnd !== order.totalVnd) {
          throw new PaymentAmountMismatchError(
            input.expectedAmountVnd < order.totalVnd ? "UNDERPAID" : "OVERPAID",
            order.totalVnd,
            input.expectedAmountVnd,
          );
        }

        if (input.actualReceivedVnd !== order.totalVnd) {
          throw new PaymentAmountMismatchError(
            input.actualReceivedVnd < order.totalVnd ? "UNDERPAID" : "OVERPAID",
            order.totalVnd,
            input.actualReceivedVnd,
          );
        }

        await deps.markOrderPaid(tx, {
          orderId: order.id,
          confirmedAt,
        });

        return {
          orderId: order.id,
          orderNumber: order.orderNumber,
          paymentMethod: order.paymentMethod,
          expectedAmountVnd: order.totalVnd,
          actualReceivedVnd: input.actualReceivedVnd,
          paymentReference: input.paymentReference?.trim() || null,
          confirmedAt: confirmedAt.toISOString(),
          confirmedByUserId: actor.userId,
          note: input.note?.trim() || null,
        };
      });
    },
  };
}

