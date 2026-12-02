import { requireAdminSessionFromHeaders } from "@/server/auth/admin-session";
import { unexpectedErrorResponse } from "@/server/http/api-errors";
import { createAdminOrderService, type ReportType } from "@/server/services/admin-order.service";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    await requireAdminSessionFromHeaders(request.headers);
  } catch (error) {
    return unexpectedErrorResponse(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const reportTypeParam = searchParams.get("type");
    const reportType: ReportType =
      reportTypeParam === "reconciliation" || reportTypeParam === "invoices"
        ? reportTypeParam
        : "orders";

    const { filename, csv } = await createAdminOrderService().getFinancialReportCsv({
      reportType,
      dateFrom: searchParams.get("dateFrom") || undefined,
      dateTo: searchParams.get("dateTo") || undefined,
    });

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
}

