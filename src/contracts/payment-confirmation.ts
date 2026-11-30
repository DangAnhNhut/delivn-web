import type { PaymentMethod } from "./order";

export type PaymentDiscrepancyType = "EXACT" | "UNDERPAID" | "OVERPAID";

export type CodReconciliationStage =
  | "ordered"
  | "confirmed"
  | "shipped"
  | "delivered"
  | "cod_collected"
  | "cod_remitted";

export type BankTransferInstructionDTO = {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  amountVnd: number;
  transferReference: string;
  vietQrPayload: string;
};

export type ManualPaymentActor = {
  userId: string;
  role: "admin" | "customer";
};

export type ManualPaymentConfirmationInput = {
  orderId: string;
  expectedAmountVnd: number;
  actualReceivedVnd: number;
  paymentReference?: string;
  note?: string;
};

export type ManualPaymentConfirmationRecord = {
  orderId: string;
  orderNumber: string;
  paymentMethod: PaymentMethod;
  expectedAmountVnd: number;
  actualReceivedVnd: number;
  paymentReference: string | null;
  confirmedAt: string;
  confirmedByUserId: string;
  note: string | null;
};

