import type { OrderStatus, PaymentMethod } from "@/contracts";
import { requireAdminSessionFromHeaders } from "@/server/auth/admin-session";
import { unexpectedErrorResponse } from "@/server/http/api-errors";
import { createAdminOrderService } from "@/server/services/admin-order.service";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    await requireAdminSessionFromHeaders(request.headers);
  } catch (error) {
    return unexpectedErrorResponse(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const service = createAdminOrderService();

    const dateFrom = searchParams.get("dateFrom") || undefined;
    const dateTo = searchParams.get("dateTo") || undefined;
    const [summary, orders] = await Promise.all([
      service.getDashboardSummary({ dateFrom, dateTo }),
      service.listOrders({
        search: searchParams.get("search") || undefined,
        orderStatus: (searchParams.get("orderStatus") as OrderStatus) || undefined,
        paymentMethod: (searchParams.get("paymentMethod") as PaymentMethod) || undefined,
        dateFrom,
        dateTo,
        page: Number(searchParams.get("page") || "1") || 1,
        pageSize: Number(searchParams.get("pageSize") || "20") || 20,
      }),
    ]);

    return Response.json(
      { summary, orders },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
}

