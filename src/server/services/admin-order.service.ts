import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";

import type {
  AdminDashboardSummaryDTO,
  AdminOrderDetailDTO,
  AdminOrderListItemDTO,
  CodReconciliationStatus,
  InvoiceStatus,
  ManualPaymentConfirmationInput,
  ManualPaymentConfirmationRecord,
  OrderStatus,
  PaymentMethod,
} from "@/contracts";
import { buildUtf8BomCsv } from "@/lib/export/csv-safe";
import type { AdminActor } from "@/server/auth/admin-session";
import { getDb, withTransaction, type DbTransaction } from "@/server/db";
import {
  adminAuditLogs,
  inventory,
  orderFulfillments,
  orderItems,
  orderStatusHistory,
  orders,
  paymentConfirmations,
} from "@/server/db/schema";
import {
  CheckoutValidationError,
  DuplicatePaymentConfirmationError,
  OrderNotConfirmableError,
  PaymentAmountMismatchError,
} from "@/server/errors/commerce-error";
import { createManualPaymentService } from "./manual-payment.service";

const VALID_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["confirmed"],
  confirmed: ["preparing"],
  preparing: ["shipping"],
  shipping: ["completed"],
  completed: [],
  cancelled: [],
};

export function validateSafeTrackingUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new CheckoutValidationError("URL tra cứu vận đơn không hợp lệ.");
  }
  if (parsed.protocol !== "https:") {
    throw new CheckoutValidationError("URL tra cứu vận đơn phải sử dụng giao thức HTTPS.");
  }
  return parsed.toString();
}

async function ensureFulfillmentRow(tx: DbTransaction, orderId: string): Promise<void> {
  await tx
    .insert(orderFulfillments)
    .values({ orderId })
    .onConflictDoNothing({ target: orderFulfillments.orderId });
}

async function appendAuditLog(
  tx: DbTransaction,
  params: {
    actorUserId: string;
    action: string;
    targetOrderId: string;
    previousValues?: Record<string, unknown>;
    newValues?: Record<string, unknown>;
    reason?: string | null;
  },
): Promise<void> {
  await tx.insert(adminAuditLogs).values({
    actorUserId: params.actorUserId,
    action: params.action,
    targetOrderId: params.targetOrderId,
    previousValues: params.previousValues ? JSON.stringify(params.previousValues) : null,
    newValues: params.newValues ? JSON.stringify(params.newValues) : null,
    reason: params.reason?.trim() || null,
  });
}

async function lockOrder(tx: DbTransaction, orderId: string) {
  const rows = await tx.execute<{
    id: string;
    order_number: string;
    subtotal_vnd: number;
    shipping_fee_vnd: number;
    total_vnd: number;
    payment_method: PaymentMethod;
    payment_status: "unpaid" | "pending" | "paid" | "failed" | "refunded";
    order_status: OrderStatus;
  }>(sql`
    select id, order_number, subtotal_vnd, shipping_fee_vnd, total_vnd, payment_method, payment_status, order_status
    from orders
    where id = ${orderId}
    for update
  `);
  const r = rows.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    orderNumber: r.order_number,
    subtotalVnd: r.subtotal_vnd,
    shippingFeeVnd: r.shipping_fee_vnd,
    totalVnd: r.total_vnd,
    paymentMethod: r.payment_method,
    paymentStatus: r.payment_status,
    orderStatus: r.order_status,
  };
}

export type AdminOrderFilter = {
  search?: string;
  orderStatus?: OrderStatus;
  paymentMethod?: PaymentMethod;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
};

export type ReportType = "orders" | "reconciliation" | "invoices";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function parseFilterBoundary(raw: string, bound: "start" | "end"): Date {
  const trimmed = raw.trim();
  const normalized = DATE_ONLY_PATTERN.test(trimmed)
    ? `${trimmed}${bound === "start" ? "T00:00:00.000+07:00" : "T23:59:59.999+07:00"}`
    : trimmed;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new CheckoutValidationError("Khoảng thời gian lọc không hợp lệ.");
  }
  return parsed;
}

function buildDateRangeConditions(dateFrom?: string, dateTo?: string): SQL[] {
  const conditions: SQL[] = [];
  if (dateFrom?.trim()) {
    conditions.push(gte(orders.createdAt, parseFilterBoundary(dateFrom, "start")));
  }
  if (dateTo?.trim()) {
    conditions.push(lte(orders.createdAt, parseFilterBoundary(dateTo, "end")));
  }
  return conditions;
}

export function createAdminOrderService() {
  const db = getDb();

  return {
    async getDashboardSummary(filter?: {
      dateFrom?: string;
      dateTo?: string;
    }): Promise<AdminDashboardSummaryDTO> {
      const conditions = buildDateRangeConditions(filter?.dateFrom, filter?.dateTo);

      const allOrders = await db
        .select({
          id: orders.id,
          orderStatus: orders.orderStatus,
          paymentStatus: orders.paymentStatus,
          paymentMethod: orders.paymentMethod,
          codReconciliationStatus: orderFulfillments.codReconciliationStatus,
          invoiceStatus: orderFulfillments.invoiceStatus,
          actualReceivedVnd: paymentConfirmations.actualReceivedVnd,
        })
        .from(orders)
        .leftJoin(orderFulfillments, eq(orderFulfillments.orderId, orders.id))
        .leftJoin(paymentConfirmations, eq(paymentConfirmations.orderId, orders.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined);

      let pendingCount = 0;
      let processingCount = 0;
      let shippingCount = 0;
      let completedCount = 0;
      let cancelledCount = 0;
      let awaitingPaymentCount = 0;
      let codAwaitingRemittanceCount = 0;
      let actualReceivedVnd = 0;
      let unrecordedInvoiceCount = 0;

      for (const row of allOrders) {
        if (row.orderStatus === "pending") pendingCount += 1;
        else if (row.orderStatus === "confirmed" || row.orderStatus === "preparing") processingCount += 1;
        else if (row.orderStatus === "shipping") shippingCount += 1;
        else if (row.orderStatus === "completed") completedCount += 1;
        else if (row.orderStatus === "cancelled") cancelledCount += 1;

        if (
          row.orderStatus !== "cancelled" &&
          (row.paymentStatus === "unpaid" || row.paymentStatus === "pending")
        ) {
          awaitingPaymentCount += 1;
        }
        if (
          row.paymentMethod === "cod" &&
          row.orderStatus !== "cancelled" &&
          row.codReconciliationStatus !== "remitted"
        ) {
          codAwaitingRemittanceCount += 1;
        }
        if (row.paymentStatus === "paid" && row.orderStatus !== "cancelled" && row.actualReceivedVnd !== null) {
          actualReceivedVnd += row.actualReceivedVnd;
        }
        if (!row.invoiceStatus || row.invoiceStatus === "not_recorded") {
          unrecordedInvoiceCount += 1;
        }
      }

      return {
        pendingCount,
        processingCount,
        shippingCount,
        completedCount,
        cancelledCount,
        awaitingPaymentCount,
        codAwaitingRemittanceCount,
        actualReceivedVnd,
        unrecordedInvoiceCount,
      };
    },

    async listOrders(filter: AdminOrderFilter = {}): Promise<{
      items: AdminOrderListItemDTO[];
      total: number;
      page: number;
      pageSize: number;
    }> {
      const page = Math.max(1, filter.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 20));
      const conditions: Array<SQL | undefined> = buildDateRangeConditions(
        filter.dateFrom,
        filter.dateTo,
      );
      if (filter.search?.trim()) {
        const term = `%${filter.search.trim()}%`;
        conditions.push(
          or(
            ilike(orders.orderNumber, term),
            ilike(orders.customerName, term),
            ilike(orders.phone, term),
          ),
        );
      }
      if (filter.orderStatus) conditions.push(eq(orders.orderStatus, filter.orderStatus));
      if (filter.paymentMethod) conditions.push(eq(orders.paymentMethod, filter.paymentMethod));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(orders)
        .where(whereClause);

      const rows = await db
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          createdAt: orders.createdAt,
          customerName: orders.customerName,
          subtotalVnd: orders.subtotalVnd,
          shippingFeeVnd: orders.shippingFeeVnd,
          totalVnd: orders.totalVnd,
          paymentMethod: orders.paymentMethod,
          paymentStatus: orders.paymentStatus,
          orderStatus: orders.orderStatus,
          carrierName: orderFulfillments.carrierName,
          trackingNumber: orderFulfillments.trackingNumber,
          codReconciliationStatus: orderFulfillments.codReconciliationStatus,
          invoiceStatus: orderFulfillments.invoiceStatus,
        })
        .from(orders)
        .leftJoin(orderFulfillments, eq(orderFulfillments.orderId, orders.id))
        .where(whereClause)
        .orderBy(desc(orders.createdAt), desc(orders.orderNumber))
        .limit(pageSize)
        .offset((page - 1) * pageSize);

      return {
        items: rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
          codReconciliationStatus: (r.codReconciliationStatus ?? "pending") as CodReconciliationStatus,
          invoiceStatus: (r.invoiceStatus ?? "not_recorded") as InvoiceStatus,
        })),
        total: countRow?.count ?? 0,
        page,
        pageSize,
      };
    },

    async getOrderDetail(orderId: string): Promise<AdminOrderDetailDTO | null> {
      const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!order) return null;

      const [items, [fulfillment], [paymentConf], history, logs] = await Promise.all([
        db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.id)),
        db.select().from(orderFulfillments).where(eq(orderFulfillments.orderId, order.id)).limit(1),
        db.select().from(paymentConfirmations).where(eq(paymentConfirmations.orderId, order.id)).limit(1),
        db
          .select()
          .from(orderStatusHistory)
          .where(eq(orderStatusHistory.orderId, order.id))
          .orderBy(asc(orderStatusHistory.createdAt), asc(orderStatusHistory.id)),
        db
          .select()
          .from(adminAuditLogs)
          .where(eq(adminAuditLogs.targetOrderId, order.id))
          .orderBy(desc(adminAuditLogs.createdAt)),
      ]);

      return {
        id: order.id,
        orderNumber: order.orderNumber,
        createdAt: order.createdAt.toISOString(),
        customer: {
          name: order.customerName,
          phone: order.phone,
          email: order.email,
          address: order.address,
          note: order.note,
        },
        subtotalVnd: order.subtotalVnd,
        shippingFeeVnd: order.shippingFeeVnd,
        totalVnd: order.totalVnd,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        orderStatus: order.orderStatus,
        items: items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          productName: i.productNameSnapshot,
          variantName: i.variantNameSnapshot,
          sku: i.skuSnapshot,
          unitPriceVnd: i.unitPriceVndSnapshot,
          quantity: i.quantity,
          lineTotalVnd: i.lineTotalVnd,
        })),
        paymentConfirmation: paymentConf
          ? {
              orderId: paymentConf.orderId,
              orderNumber: order.orderNumber,
              paymentMethod: paymentConf.paymentMethod,
              expectedAmountVnd: paymentConf.expectedAmountVnd,
              actualReceivedVnd: paymentConf.actualReceivedVnd,
              paymentReference: paymentConf.paymentReference,
              confirmedAt: paymentConf.confirmedAt.toISOString(),
              confirmedByUserId: paymentConf.confirmedByUserId,
              note: paymentConf.note,
            }
          : null,
        fulfillment: {
          carrierName: fulfillment?.carrierName ?? null,
          trackingNumber: fulfillment?.trackingNumber ?? null,
          trackingUrl: fulfillment?.trackingUrl ?? null,
          handedOverAt: fulfillment?.handedOverAt?.toISOString() ?? null,
          deliveredAt: fulfillment?.deliveredAt?.toISOString() ?? null,
          shippingNote: fulfillment?.shippingNote ?? null,
          codCollectedAmountVnd: fulfillment?.codCollectedAmountVnd ?? null,
          codCollectedAt: fulfillment?.codCollectedAt?.toISOString() ?? null,
          codRemittedAmountVnd: fulfillment?.codRemittedAmountVnd ?? null,
          actualCarrierShippingCostVnd: fulfillment?.actualCarrierShippingCostVnd ?? null,
          verifiedDeductionsVnd: fulfillment?.verifiedDeductionsVnd ?? null,
          codRemittanceReference: fulfillment?.codRemittanceReference ?? null,
          codRemittedAt: fulfillment?.codRemittedAt?.toISOString() ?? null,
          codReconciledByUserId: fulfillment?.codReconciledByUserId ?? null,
          codReconciliationStatus: (fulfillment?.codReconciliationStatus ?? "pending") as CodReconciliationStatus,
          cancelReason: fulfillment?.cancelReason ?? null,
          cancelledByUserId: fulfillment?.cancelledByUserId ?? null,
          cancelledAt: fulfillment?.cancelledAt?.toISOString() ?? null,
          refundRequired: fulfillment?.refundRequired ?? false,
          refundAmountVnd: fulfillment?.refundAmountVnd ?? null,
          refundReference: fulfillment?.refundReference ?? null,
          refundedAt: fulfillment?.refundedAt?.toISOString() ?? null,
          refundConfirmedByUserId: fulfillment?.refundConfirmedByUserId ?? null,
          invoiceStatus: (fulfillment?.invoiceStatus ?? "not_recorded") as InvoiceStatus,
          invoiceNumber: fulfillment?.invoiceNumber ?? null,
          invoiceSeries: fulfillment?.invoiceSeries ?? null,
          invoiceIssueDate: fulfillment?.invoiceIssueDate ?? null,
          invoiceProviderRef: fulfillment?.invoiceProviderRef ?? null,
          invoiceAmountVnd: fulfillment?.invoiceAmountVnd ?? null,
          invoiceAdjustmentRef: fulfillment?.invoiceAdjustmentRef ?? null,
          invoiceNote: fulfillment?.invoiceNote ?? null,
          bankName: fulfillment?.bankName ?? null,
          bankAccountNumber: fulfillment?.bankAccountNumber ?? null,
          bankAccountHolder: fulfillment?.bankAccountHolder ?? null,
          transferReference: fulfillment?.transferReference ?? null,
          vietqrPayload: fulfillment?.vietqrPayload ?? null,
        },
        statusHistory: history.map((h) => ({
          id: h.id,
          fromStatus: h.fromStatus,
          toStatus: h.toStatus,
          note: h.note,
          createdAt: h.createdAt.toISOString(),
        })),
        auditLogs: logs.map((l) => ({
          id: l.id,
          actorUserId: l.actorUserId,
          action: l.action,
          previousValues: l.previousValues,
          newValues: l.newValues,
          reason: l.reason,
          createdAt: l.createdAt.toISOString(),
        })),
      };
    },

    async transitionOrderStatus(
      orderId: string,
      toStatus: OrderStatus,
      actor: AdminActor,
      note?: string,
    ): Promise<void> {
      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");

        const allowed = VALID_TRANSITIONS[order.orderStatus];
        if (!allowed.includes(toStatus)) {
          throw new OrderNotConfirmableError(
            `Không thể chuyển trạng thái từ ${order.orderStatus} sang ${toStatus}.`,
          );
        }

        const now = new Date();
        await tx
          .update(orders)
          .set({ orderStatus: toStatus, updatedAt: now })
          .where(eq(orders.id, orderId));

        await tx.insert(orderStatusHistory).values({
          orderId,
          fromStatus: order.orderStatus,
          toStatus,
          note: note?.trim() || null,
        });

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "ORDER_STATUS_TRANSITION",
          targetOrderId: orderId,
          previousValues: { orderStatus: order.orderStatus },
          newValues: { orderStatus: toStatus },
          reason: note,
        });
      });
    },

    async confirmManualPayment(
      input: ManualPaymentConfirmationInput,
      actor: AdminActor,
    ): Promise<ManualPaymentConfirmationRecord> {
      const manualPaymentService = createManualPaymentService<DbTransaction>({
        withTransaction,
        lockOrderForPaymentUpdate: async (tx, orderId) => lockOrder(tx, orderId),
        markOrderPaid: async (tx, { orderId, confirmedAt }) => {
          const orderBefore = await lockOrder(tx, orderId);
          if (!orderBefore) throw new OrderNotConfirmableError();

          const updated = await tx
            .update(orders)
            .set({ paymentStatus: "paid", updatedAt: confirmedAt })
            .where(and(eq(orders.id, orderId), sql`${orders.paymentStatus} != 'paid'`))
            .returning({ id: orders.id });

          if (updated.length === 0) {
            throw new DuplicatePaymentConfirmationError();
          }

          await tx.insert(paymentConfirmations).values({
            orderId,
            paymentMethod: orderBefore.paymentMethod,
            expectedAmountVnd: orderBefore.totalVnd,
            actualReceivedVnd: input.actualReceivedVnd,
            paymentReference: input.paymentReference?.trim() || null,
            confirmedByUserId: actor.userId,
            confirmedAt,
            note: input.note?.trim() || null,
          });

          await appendAuditLog(tx, {
            actorUserId: actor.userId,
            action: "MANUAL_PAYMENT_CONFIRMED",
            targetOrderId: orderId,
            previousValues: { paymentStatus: orderBefore.paymentStatus },
            newValues: {
              paymentStatus: "paid",
              actualReceivedVnd: input.actualReceivedVnd,
              paymentReference: input.paymentReference?.trim() || null,
            },
            reason: input.note,
          });
        },
      });

      return manualPaymentService.confirmPayment(input, {
        userId: actor.userId,
        role: actor.role,
      });
    },

    async updateShippingFulfillment(
      orderId: string,
      input: {
        carrierName?: string | null;
        trackingNumber?: string | null;
        trackingUrl?: string | null;
        handedOverAt?: string | null;
        deliveredAt?: string | null;
        shippingNote?: string | null;
      },
      actor: AdminActor,
    ): Promise<void> {
      const safeTrackingUrl = validateSafeTrackingUrl(input.trackingUrl);

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");

        await ensureFulfillmentRow(tx, orderId);
        await tx
          .update(orderFulfillments)
          .set({
            carrierName: input.carrierName?.trim() || null,
            trackingNumber: input.trackingNumber?.trim() || null,
            trackingUrl: safeTrackingUrl,
            handedOverAt: input.handedOverAt ? new Date(input.handedOverAt) : null,
            deliveredAt: input.deliveredAt ? new Date(input.deliveredAt) : null,
            shippingNote: input.shippingNote?.trim() || null,
            updatedAt: new Date(),
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "SHIPPING_FULFILLMENT_UPDATED",
          targetOrderId: orderId,
          newValues: {
            carrierName: input.carrierName?.trim() || null,
            trackingNumber: input.trackingNumber?.trim() || null,
            trackingUrl: safeTrackingUrl,
          },
          reason: input.shippingNote,
        });
      });
    },

    async recordCodCollection(
      orderId: string,
      input: { collectedAmountVnd: number; collectedAt?: string; note?: string },
      actor: AdminActor,
    ): Promise<void> {
      if (!Number.isInteger(input.collectedAmountVnd) || input.collectedAmountVnd < 0) {
        throw new CheckoutValidationError("Số tiền COD đã thu không hợp lệ.");
      }

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");
        if (order.paymentMethod !== "cod" || order.orderStatus === "cancelled") {
          throw new OrderNotConfirmableError("Chỉ ghi nhận thu hộ COD cho đơn COD hợp lệ.");
        }

        await ensureFulfillmentRow(tx, orderId);
        const [existing] = await tx
          .select()
          .from(orderFulfillments)
          .where(eq(orderFulfillments.orderId, orderId))
          .limit(1);
        if (existing?.codReconciliationStatus === "remitted") {
          throw new DuplicatePaymentConfirmationError();
        }

        const collectedAt = input.collectedAt ? new Date(input.collectedAt) : new Date();
        await tx
          .update(orderFulfillments)
          .set({
            codCollectedAmountVnd: input.collectedAmountVnd,
            codCollectedAt: collectedAt,
            codReconciliationStatus: "collected",
            updatedAt: new Date(),
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "COD_COLLECTION_RECORDED",
          targetOrderId: orderId,
          newValues: {
            codCollectedAmountVnd: input.collectedAmountVnd,
            codReconciliationStatus: "collected",
          },
          reason: input.note,
        });
      });
    },

    async recordCodRemittance(
      orderId: string,
      input: {
        remittedAmountVnd: number;
        actualCarrierShippingCostVnd?: number | null;
        verifiedDeductionsVnd?: number | null;
        remittanceReference: string;
        remittedAt?: string;
        note?: string;
      },
      actor: AdminActor,
    ): Promise<void> {
      if (
        !Number.isInteger(input.remittedAmountVnd) ||
        input.remittedAmountVnd < 0 ||
        !input.remittanceReference.trim()
      ) {
        throw new CheckoutValidationError("Thông tin đối soát COD chuyển về công ty không hợp lệ.");
      }
      if (
        input.actualCarrierShippingCostVnd !== undefined &&
        input.actualCarrierShippingCostVnd !== null &&
        (!Number.isInteger(input.actualCarrierShippingCostVnd) || input.actualCarrierShippingCostVnd < 0)
      ) {
        throw new CheckoutValidationError("Chi phí vận chuyển thực tế không hợp lệ.");
      }
      if (
        input.verifiedDeductionsVnd !== undefined &&
        input.verifiedDeductionsVnd !== null &&
        (!Number.isInteger(input.verifiedDeductionsVnd) || input.verifiedDeductionsVnd < 0)
      ) {
        throw new CheckoutValidationError("Khoản khấu trừ không hợp lệ.");
      }

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");
        if (order.paymentMethod !== "cod" || order.orderStatus === "cancelled") {
          throw new OrderNotConfirmableError("Đơn hàng không hợp lệ để đối soát COD.");
        }

        await ensureFulfillmentRow(tx, orderId);
        const [existing] = await tx
          .select()
          .from(orderFulfillments)
          .where(eq(orderFulfillments.orderId, orderId))
          .limit(1);
        if (existing?.codReconciliationStatus === "remitted") {
          throw new DuplicatePaymentConfirmationError();
        }

        const remittedAt = input.remittedAt ? new Date(input.remittedAt) : new Date();
        await tx
          .update(orderFulfillments)
          .set({
            codRemittedAmountVnd: input.remittedAmountVnd,
            actualCarrierShippingCostVnd: input.actualCarrierShippingCostVnd ?? null,
            verifiedDeductionsVnd: input.verifiedDeductionsVnd ?? null,
            codRemittanceReference: input.remittanceReference.trim(),
            codRemittedAt: remittedAt,
            codReconciledByUserId: actor.userId,
            codReconciliationStatus: "remitted",
            updatedAt: new Date(),
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "COD_REMITTANCE_RECORDED",
          targetOrderId: orderId,
          newValues: {
            codRemittedAmountVnd: input.remittedAmountVnd,
            actualCarrierShippingCostVnd: input.actualCarrierShippingCostVnd ?? null,
            verifiedDeductionsVnd: input.verifiedDeductionsVnd ?? null,
            codRemittanceReference: input.remittanceReference.trim(),
            codReconciliationStatus: "remitted",
          },
          reason: input.note,
        });
      });
    },

    async cancelOrder(
      orderId: string,
      input: { reason: string; releaseReservedInventory?: boolean },
      actor: AdminActor,
    ): Promise<void> {
      if (!input.reason.trim()) {
        throw new CheckoutValidationError("Vui lòng nhập lý do hủy đơn.");
      }

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");
        if (order.orderStatus === "cancelled") {
          throw new OrderNotConfirmableError("Đơn hàng đã bị hủy trước đó.");
        }
        if (order.orderStatus === "completed") {
          throw new OrderNotConfirmableError("Không thể hủy đơn hàng đã hoàn thành.");
        }

        const now = new Date();
        const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        const shouldReleaseInventory =
          input.releaseReservedInventory !== false &&
          (order.orderStatus === "pending" ||
            order.orderStatus === "confirmed" ||
            order.orderStatus === "preparing");

        if (shouldReleaseInventory && items.length > 0) {
          const sortedVariantIds = items.map((i) => i.variantId).sort();
          await tx
            .select()
            .from(inventory)
            .where(inArray(inventory.variantId, sortedVariantIds))
            .for("update");

          for (const item of items) {
            await tx
              .update(inventory)
              .set({
                reservedQuantity: sql`greatest(0, ${inventory.reservedQuantity} - ${item.quantity})`,
              })
              .where(eq(inventory.variantId, item.variantId));
          }
        }

        await tx
          .update(orders)
          .set({ orderStatus: "cancelled", updatedAt: now })
          .where(eq(orders.id, orderId));

        const refundRequired = order.paymentStatus === "paid";
        await ensureFulfillmentRow(tx, orderId);
        await tx
          .update(orderFulfillments)
          .set({
            cancelReason: input.reason.trim(),
            cancelledByUserId: actor.userId,
            cancelledAt: now,
            refundRequired,
            refundAmountVnd: refundRequired ? order.totalVnd : null,
            updatedAt: now,
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await tx.insert(orderStatusHistory).values({
          orderId,
          fromStatus: order.orderStatus,
          toStatus: "cancelled",
          note: input.reason.trim(),
        });

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "ORDER_CANCELLED",
          targetOrderId: orderId,
          previousValues: { orderStatus: order.orderStatus, paymentStatus: order.paymentStatus },
          newValues: {
            orderStatus: "cancelled",
            refundRequired,
            releasedInventory: shouldReleaseInventory,
          },
          reason: input.reason.trim(),
        });
      });
    },

    async recordRefund(
      orderId: string,
      input: { refundAmountVnd: number; refundReference: string; note?: string },
      actor: AdminActor,
    ): Promise<void> {
      if (
        !Number.isInteger(input.refundAmountVnd) ||
        input.refundAmountVnd <= 0 ||
        !input.refundReference.trim()
      ) {
        throw new CheckoutValidationError("Số tiền hoàn hoặc mã tham chiếu hoàn tiền không hợp lệ.");
      }

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");
        if (order.paymentStatus === "refunded") {
          throw new DuplicatePaymentConfirmationError();
        }
        if (order.orderStatus !== "cancelled" || order.paymentStatus !== "paid") {
          throw new OrderNotConfirmableError(
            "Chỉ ghi nhận hoàn tiền cho đơn đã hủy và đã được xác nhận thanh toán trước đó.",
          );
        }
        if (input.refundAmountVnd > order.totalVnd) {
          throw new PaymentAmountMismatchError("OVERPAID", order.totalVnd, input.refundAmountVnd);
        }

        const now = new Date();
        await tx
          .update(orders)
          .set({ paymentStatus: "refunded", updatedAt: now })
          .where(eq(orders.id, orderId));

        await ensureFulfillmentRow(tx, orderId);
        await tx
          .update(orderFulfillments)
          .set({
            refundAmountVnd: input.refundAmountVnd,
            refundReference: input.refundReference.trim(),
            refundedAt: now,
            refundConfirmedByUserId: actor.userId,
            updatedAt: now,
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "REFUND_RECORDED",
          targetOrderId: orderId,
          previousValues: { paymentStatus: order.paymentStatus },
          newValues: {
            paymentStatus: "refunded",
            refundAmountVnd: input.refundAmountVnd,
            refundReference: input.refundReference.trim(),
          },
          reason: input.note,
        });
      });
    },

    async updateInvoiceReference(
      orderId: string,
      input: {
        invoiceStatus: InvoiceStatus;
        invoiceNumber?: string | null;
        invoiceSeries?: string | null;
        invoiceIssueDate?: string | null;
        invoiceProviderRef?: string | null;
        invoiceAmountVnd?: number | null;
        invoiceAdjustmentRef?: string | null;
        invoiceNote?: string | null;
      },
      actor: AdminActor,
    ): Promise<void> {
      if (
        input.invoiceAmountVnd !== undefined &&
        input.invoiceAmountVnd !== null &&
        (!Number.isInteger(input.invoiceAmountVnd) || input.invoiceAmountVnd < 0)
      ) {
        throw new CheckoutValidationError("Giá trị hóa đơn không hợp lệ.");
      }

      await withTransaction(async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (!order) throw new OrderNotConfirmableError("Không tìm thấy đơn hàng.");

        await ensureFulfillmentRow(tx, orderId);
        await tx
          .update(orderFulfillments)
          .set({
            invoiceStatus: input.invoiceStatus,
            invoiceNumber: input.invoiceNumber?.trim() || null,
            invoiceSeries: input.invoiceSeries?.trim() || null,
            invoiceIssueDate: input.invoiceIssueDate?.trim() || null,
            invoiceProviderRef: input.invoiceProviderRef?.trim() || null,
            invoiceAmountVnd: input.invoiceAmountVnd ?? null,
            invoiceAdjustmentRef: input.invoiceAdjustmentRef?.trim() || null,
            invoiceNote: input.invoiceNote?.trim() || null,
            updatedAt: new Date(),
          })
          .where(eq(orderFulfillments.orderId, orderId));

        await appendAuditLog(tx, {
          actorUserId: actor.userId,
          action: "INVOICE_REFERENCE_UPDATED",
          targetOrderId: orderId,
          newValues: {
            invoiceStatus: input.invoiceStatus,
            invoiceNumber: input.invoiceNumber?.trim() || null,
            invoiceSeries: input.invoiceSeries?.trim() || null,
            invoiceIssueDate: input.invoiceIssueDate?.trim() || null,
          },
          reason: input.invoiceNote,
        });
      });
    },

    async getFinancialReportCsv(params: {
      reportType: ReportType;
      dateFrom?: string;
      dateTo?: string;
    }): Promise<{ filename: string; csv: string }> {
      const conditions = buildDateRangeConditions(params.dateFrom, params.dateTo);

      const rows = await db
        .select({
          orderNumber: orders.orderNumber,
          createdAt: orders.createdAt,
          orderStatus: orders.orderStatus,
          subtotalVnd: orders.subtotalVnd,
          shippingFeeVnd: orders.shippingFeeVnd,
          totalVnd: orders.totalVnd,
          paymentMethod: orders.paymentMethod,
          paymentStatus: orders.paymentStatus,
          actualReceivedVnd: paymentConfirmations.actualReceivedVnd,
          paymentReference: paymentConfirmations.paymentReference,
          confirmedAt: paymentConfirmations.confirmedAt,
          codCollectedAmountVnd: orderFulfillments.codCollectedAmountVnd,
          codRemittedAmountVnd: orderFulfillments.codRemittedAmountVnd,
          actualCarrierShippingCostVnd: orderFulfillments.actualCarrierShippingCostVnd,
          verifiedDeductionsVnd: orderFulfillments.verifiedDeductionsVnd,
          codReconciliationStatus: orderFulfillments.codReconciliationStatus,
          refundAmountVnd: orderFulfillments.refundAmountVnd,
          invoiceStatus: orderFulfillments.invoiceStatus,
          invoiceNumber: orderFulfillments.invoiceNumber,
          invoiceIssueDate: orderFulfillments.invoiceIssueDate,
          invoiceAdjustmentRef: orderFulfillments.invoiceAdjustmentRef,
        })
        .from(orders)
        .leftJoin(orderFulfillments, eq(orderFulfillments.orderId, orders.id))
        .leftJoin(paymentConfirmations, eq(paymentConfirmations.orderId, orders.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(orders.createdAt));

      if (params.reportType === "orders") {
        const csv = buildUtf8BomCsv(
          [
            "Ma don hang",
            "Ngay tao",
            "Trang thai don",
            "Tien hang (VND)",
            "Phi van chuyen (VND)",
            "Tong thanh toan (VND)",
            "Phuong thuc thanh toan",
            "Trang thai thanh toan",
            "So hoa don",
          ],
          rows.map((r) => [
            r.orderNumber,
            r.createdAt.toISOString(),
            r.orderStatus,
            r.subtotalVnd,
            r.shippingFeeVnd,
            r.totalVnd,
            r.paymentMethod,
            r.paymentStatus,
            r.invoiceNumber,
          ]),
        );
        return { filename: "delivn-orders-report.csv", csv };
      }

      if (params.reportType === "reconciliation") {
        const csv = buildUtf8BomCsv(
          [
            "Ma don hang",
            "So tien du kien (VND)",
            "Thuc nhan xac nhan (VND)",
            "Phuong thuc",
            "Ma tham chieu TT",
            "Thoi gian xac nhan TT",
            "COD da thu (VND)",
            "COD ve cong ty (VND)",
            "Phi VC thuc te (VND)",
            "Khau tru xac minh (VND)",
            "Hoan tien (VND)",
            "Trang thai doi soat COD",
          ],
          rows.map((r) => [
            r.orderNumber,
            r.totalVnd,
            r.actualReceivedVnd,
            r.paymentMethod,
            r.paymentReference,
            r.confirmedAt?.toISOString() ?? null,
            r.codCollectedAmountVnd,
            r.codRemittedAmountVnd,
            r.actualCarrierShippingCostVnd,
            r.verifiedDeductionsVnd,
            r.refundAmountVnd,
            r.codReconciliationStatus ?? "pending",
          ]),
        );
        return { filename: "delivn-payment-reconciliation.csv", csv };
      }

      const csv = buildUtf8BomCsv(
        [
          "Ma don hang",
          "Tong don (VND)",
          "Trang thai hoa don",
          "So hoa don",
          "Ngay phat hanh",
          "Tham chieu dieu chinh/thay the",
        ],
        rows.map((r) => [
          r.orderNumber,
          r.totalVnd,
          r.invoiceStatus ?? "not_recorded",
          r.invoiceNumber,
          r.invoiceIssueDate,
          r.invoiceAdjustmentRef,
        ]),
      );
      return { filename: "delivn-invoice-tracking.csv", csv };
    },
  };
}

