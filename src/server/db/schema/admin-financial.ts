import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { orders, paymentMethodEnum } from "./orders";

export const paymentConfirmations = pgTable(
  "payment_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "restrict" }),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    expectedAmountVnd: integer("expected_amount_vnd").notNull(),
    actualReceivedVnd: integer("actual_received_vnd").notNull(),
    paymentReference: text("payment_reference"),
    confirmedByUserId: uuid("confirmed_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict", onUpdate: "restrict" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("payment_confirmations_order_id_unique").on(table.orderId),
    uniqueIndex("payment_confirmations_reference_unique")
      .on(table.paymentReference)
      .where(sql`${table.paymentReference} IS NOT NULL`),
    check("payment_confirmations_expected_nonnegative", sql`${table.expectedAmountVnd} >= 0`),
    check("payment_confirmations_actual_nonnegative", sql`${table.actualReceivedVnd} >= 0`),
  ],
);

export const orderFulfillments = pgTable(
  "order_fulfillments",
  {
    orderId: uuid("order_id")
      .primaryKey()
      .references(() => orders.id, { onDelete: "restrict", onUpdate: "restrict" }),
    carrierName: text("carrier_name"),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    handedOverAt: timestamp("handed_over_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    shippingNote: text("shipping_note"),

    codCollectedAmountVnd: integer("cod_collected_amount_vnd"),
    codCollectedAt: timestamp("cod_collected_at", { withTimezone: true }),
    codRemittedAmountVnd: integer("cod_remitted_amount_vnd"),
    actualCarrierShippingCostVnd: integer("actual_carrier_shipping_cost_vnd"),
    verifiedDeductionsVnd: integer("verified_deductions_vnd"),
    codRemittanceReference: text("cod_remittance_reference"),
    codRemittedAt: timestamp("cod_remitted_at", { withTimezone: true }),
    codReconciledByUserId: uuid("cod_reconciled_by_user_id").references(() => user.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    codReconciliationStatus: text("cod_reconciliation_status").default("pending").notNull(),

    cancelReason: text("cancel_reason"),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => user.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    refundRequired: boolean("refund_required").default(false).notNull(),
    refundAmountVnd: integer("refund_amount_vnd"),
    refundReference: text("refund_reference"),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    refundConfirmedByUserId: uuid("refund_confirmed_by_user_id").references(() => user.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),

    invoiceStatus: text("invoice_status").default("not_recorded").notNull(),
    invoiceNumber: text("invoice_number"),
    invoiceSeries: text("invoice_series"),
    invoiceIssueDate: text("invoice_issue_date"),
    invoiceProviderRef: text("invoice_provider_ref"),
    invoiceAmountVnd: integer("invoice_amount_vnd"),
    invoiceAdjustmentRef: text("invoice_adjustment_ref"),
    invoiceNote: text("invoice_note"),

    bankName: text("bank_name"),
    bankAccountNumber: text("bank_account_number"),
    bankAccountHolder: text("bank_account_holder"),
    transferReference: text("transfer_reference"),
    vietqrPayload: text("vietqr_payload"),

    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("order_fulfillments_cod_status_idx").on(table.codReconciliationStatus),
    index("order_fulfillments_invoice_status_idx").on(table.invoiceStatus),
  ],
);

export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict", onUpdate: "restrict" }),
    action: text("action").notNull(),
    targetOrderId: uuid("target_order_id").references(() => orders.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    previousValues: text("previous_values"),
    newValues: text("new_values"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("admin_audit_logs_order_created_idx").on(table.targetOrderId, table.createdAt),
    index("admin_audit_logs_created_at_idx").on(table.createdAt),
  ],
);

