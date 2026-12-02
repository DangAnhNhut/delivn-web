import { beforeEach, describe, expect, it, vi } from "vitest";

import { CommerceError } from "@/server/errors/commerce-error";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getSummary: vi.fn(),
  listOrders: vi.fn(),
  exportCsv: vi.fn(),
}));

vi.mock("@/server/auth/admin-session", () => ({
  requireAdminSessionFromHeaders: mocks.requireAdmin,
}));

vi.mock("@/server/services/admin-order.service", () => ({
  createAdminOrderService: () => ({
    getDashboardSummary: mocks.getSummary,
    listOrders: mocks.listOrders,
    getFinancialReportCsv: mocks.exportCsv,
  }),
}));

import { GET as getAdminOrders } from "./route";
import { GET as exportAdminReport } from "../reports/export/route";

describe("Admin API authorization & no-store", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects guest (401) and customer (403) on /api/admin/orders and /api/admin/reports/export", async () => {
    mocks.requireAdmin.mockRejectedValueOnce(
      new CommerceError("AUTHENTICATION_REQUIRED", "Vui lòng đăng nhập.", 401),
    );
    const guestRes = await getAdminOrders(new Request("http://local/api/admin/orders"));
    expect(guestRes.status).toBe(401);
    expect(guestRes.headers.get("Cache-Control")).toBe("no-store");

    mocks.requireAdmin.mockRejectedValueOnce(
      new CommerceError("FORBIDDEN", "Bạn không có quyền truy cập khu vực quản trị.", 403),
    );
    const custRes = await getAdminOrders(new Request("http://local/api/admin/orders"));
    expect(custRes.status).toBe(403);
    expect(custRes.headers.get("Cache-Control")).toBe("no-store");

    mocks.requireAdmin.mockRejectedValueOnce(
      new CommerceError("FORBIDDEN", "Bạn không có quyền truy cập khu vực quản trị.", 403),
    );
    const expRes = await exportAdminReport(new Request("http://local/api/admin/reports/export?type=orders"));
    expect(expRes.status).toBe(403);
    expect(expRes.headers.get("Cache-Control")).toBe("no-store");
  });

  it("allows valid admin with Cache-Control: no-store", async () => {
    mocks.requireAdmin.mockResolvedValue({ userId: "admin-1", role: "admin" });
    mocks.getSummary.mockResolvedValue({ pendingCount: 0 });
    mocks.listOrders.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

    const res = await getAdminOrders(new Request("http://local/api/admin/orders"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
