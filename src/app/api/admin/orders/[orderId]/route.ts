import { z } from "zod";

import { requireAdminSessionFromHeaders } from "@/server/auth/admin-session";
import { invalidJsonResponse, unexpectedErrorResponse, validationErrorResponse } from "@/server/http/api-errors";
import { createAdminOrderService } from "@/server/services/admin-order.service";

export const runtime = "nodejs";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("transition_status"),
    toStatus: z.enum(["confirmed", "preparing", "shipping", "completed"]),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("confirm_payment"),
    expectedAmountVnd: z.number().int().nonnegative(),
    actualReceivedVnd: z.number().int().nonnegative(),
    paymentReference: z.string().max(120).optional(),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("update_shipping"),
    carrierName: z.string().max(120).nullable().optional(),
    trackingNumber: z.string().max(120).nullable().optional(),
    trackingUrl: z.string().max(500).nullable().optional(),
    handedOverAt: z.string().nullable().optional(),
    deliveredAt: z.string().nullable().optional(),
    shippingNote: z.string().max(500).nullable().optional(),
  }),
  z.object({
    action: z.literal("record_cod_collection"),
    collectedAmountVnd: z.number().int().nonnegative(),
    collectedAt: z.string().optional(),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("record_cod_remittance"),
    remittedAmountVnd: z.number().int().nonnegative(),
    actualCarrierShippingCostVnd: z.number().int().nonnegative().nullable().optional(),
    verifiedDeductionsVnd: z.number().int().nonnegative().nullable().optional(),
    remittanceReference: z.string().trim().min(1).max(120),
    remittedAt: z.string().optional(),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("cancel_order"),
    reason: z.string().trim().min(1).max(500),
    releaseReservedInventory: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("record_refund"),
    refundAmountVnd: z.number().int().positive(),
    refundReference: z.string().trim().min(1).max(120),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("update_invoice"),
    invoiceStatus: z.enum(["not_recorded", "pending", "issued", "adjusted", "replaced"]),
    invoiceNumber: z.string().max(120).nullable().optional(),
    invoiceSeries: z.string().max(60).nullable().optional(),
    invoiceIssueDate: z.string().max(40).nullable().optional(),
    invoiceProviderRef: z.string().max(120).nullable().optional(),
    invoiceAmountVnd: z.number().int().nonnegative().nullable().optional(),
    invoiceAdjustmentRef: z.string().max(120).nullable().optional(),
    invoiceNote: z.string().max(500).nullable().optional(),
  }),
]);

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
): Promise<Response> {
  try {
    await requireAdminSessionFromHeaders(request.headers);
  } catch (error) {
    return unexpectedErrorResponse(error);
  }

  try {
    const { orderId } = await context.params;
    const order = await createAdminOrderService().getOrderDetail(orderId);
    if (!order) {
      return Response.json(
        { error: { code: "NOT_FOUND", message: "Không tìm thấy đơn hàng." } },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(order, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
): Promise<Response> {
  let actor;
  try {
    actor = await requireAdminSessionFromHeaders(request.headers);
  } catch (error) {
    return unexpectedErrorResponse(error);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const { orderId } = await context.params;
    const service = createAdminOrderService();
    const body = parsed.data;

    switch (body.action) {
      case "transition_status":
        await service.transitionOrderStatus(orderId, body.toStatus, actor, body.note);
        break;
      case "confirm_payment":
        await service.confirmManualPayment(
          {
            orderId,
            expectedAmountVnd: body.expectedAmountVnd,
            actualReceivedVnd: body.actualReceivedVnd,
            paymentReference: body.paymentReference,
            note: body.note,
          },
          actor,
        );
        break;
      case "update_shipping":
        await service.updateShippingFulfillment(orderId, body, actor);
        break;
      case "record_cod_collection":
        await service.recordCodCollection(orderId, body, actor);
        break;
      case "record_cod_remittance":
        await service.recordCodRemittance(orderId, body, actor);
        break;
      case "cancel_order":
        await service.cancelOrder(orderId, body, actor);
        break;
      case "record_refund":
        await service.recordRefund(orderId, body, actor);
        break;
      case "update_invoice":
        await service.updateInvoiceReference(orderId, body, actor);
        break;
    }

    const updated = await service.getOrderDetail(orderId);
    return Response.json(updated, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
}

