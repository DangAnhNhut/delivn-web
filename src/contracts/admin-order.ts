import type { OrderStatus, PaymentMethod, PaymentStatus } from "./order";
import type { ManualPaymentConfirmationRecord } from "./payment-confirmation";

export type CodReconciliationStatus = "pending" | "collected" | "remitted";
export type InvoiceStatus = "not_recorded" | "pending" | "issued" | "adjusted" | "replaced";

export type AdminDashboardSummaryDTO = {
  pendingCount: number;
  processingCount: number;
  shippingCount: number;
  completedCount: number;
  cancelledCount: number;
  awaitingPaymentCount: number;
  codAwaitingRemittanceCount: number;
  actualReceivedVnd: number;
  unrecordedInvoiceCount: number;
};

export type AdminOrderListItemDTO = {
  id: string;
  orderNumber: string;
  createdAt: string;
  customerName: string;
  subtotalVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  carrierName: string | null;
  trackingNumber: string | null;
  codReconciliationStatus: CodReconciliationStatus;
  invoiceStatus: InvoiceStatus;
};

export type AdminOrderDetailDTO = {
  id: string;
  orderNumber: string;
  createdAt: string;
  customer: {
    name: string;
    phone: string;
    email: string | null;
    address: string;
    note: string | null;
  };
  subtotalVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  items: Array<{
    productId: string;
    variantId: string;
    productName: string;
    variantName: string;
    sku: string;
    unitPriceVnd: number;
    quantity: number;
    lineTotalVnd: number;
  }>;
  paymentConfirmation: ManualPaymentConfirmationRecord | null;
  fulfillment: {
    carrierName: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    handedOverAt: string | null;
    deliveredAt: string | null;
    shippingNote: string | null;
    codCollectedAmountVnd: number | null;
    codCollectedAt: string | null;
    codRemittedAmountVnd: number | null;
    actualCarrierShippingCostVnd: number | null;
    verifiedDeductionsVnd: number | null;
    codRemittanceReference: string | null;
    codRemittedAt: string | null;
    codReconciledByUserId: string | null;
    codReconciliationStatus: CodReconciliationStatus;
    cancelReason: string | null;
    cancelledByUserId: string | null;
    cancelledAt: string | null;
    refundRequired: boolean;
    refundAmountVnd: number | null;
    refundReference: string | null;
    refundedAt: string | null;
    refundConfirmedByUserId: string | null;
    invoiceStatus: InvoiceStatus;
    invoiceNumber: string | null;
    invoiceSeries: string | null;
    invoiceIssueDate: string | null;
    invoiceProviderRef: string | null;
    invoiceAmountVnd: number | null;
    invoiceAdjustmentRef: string | null;
    invoiceNote: string | null;
    bankName: string | null;
    bankAccountNumber: string | null;
    bankAccountHolder: string | null;
    transferReference: string | null;
    vietqrPayload: string | null;
  };
  statusHistory: Array<{
    id: string;
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    note: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    actorUserId: string;
    action: string;
    previousValues: string | null;
    newValues: string | null;
    reason: string | null;
    createdAt: string;
  }>;
};

