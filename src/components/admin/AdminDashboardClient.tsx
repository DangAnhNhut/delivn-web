"use client";

import Link from "next/link";
import { useCallback, useState } from "react";

import type {
  AdminDashboardSummaryDTO,
  AdminOrderListItemDTO,
  OrderStatus,
  PaymentMethod,
} from "@/contracts";
import { formatVnd } from "@/lib/storefront/product-presentation";

type Props = {
  initialSummary: AdminDashboardSummaryDTO;
  initialOrders: {
    items: AdminOrderListItemDTO[];
    total: number;
    page: number;
    pageSize: number;
  };
  adminEmail: string;
};

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  preparing: "Đang chuẩn bị",
  shipping: "Đang giao",
  completed: "Đã giao",
  cancelled: "Đã hủy",
};

export function AdminDashboardClient({ initialSummary, initialOrders, adminEmail }: Props) {
  const [summary, setSummary] = useState(initialSummary);
  const [ordersData, setOrdersData] = useState(initialOrders);
  const [search, setSearch] = useState("");
  const [orderStatus, setOrderStatus] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async (targetPage = 1) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (orderStatus) qs.set("orderStatus", orderStatus);
      if (paymentMethod) qs.set("paymentMethod", paymentMethod);
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      qs.set("page", String(targetPage));

      const res = await fetch(`/api/admin/orders?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Không thể tải danh sách đơn hàng.");
      const data = await res.json();
      setSummary(data.summary);
      setOrdersData(data.orders);
      setPage(targetPage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Đã xảy ra lỗi.");
    } finally {
      setLoading(false);
    }
  }, [search, orderStatus, paymentMethod, dateFrom, dateTo]);

  const buildExportUrl = (type: "orders" | "reconciliation" | "invoices") => {
    const qs = new URLSearchParams({ type });
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);
    return `/api/admin/reports/export?${qs.toString()}`;
  };

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="text-xs font-bold tracking-[0.2em] text-accent uppercase">
            QUẢN TRỊ DELIVN
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-[-0.03em] text-foreground uppercase sm:text-4xl">
            ĐƠN HÀNG &amp; ĐỐI SOÁT TÀI CHÍNH
          </h1>
          <p className="mt-2 text-sm text-foreground-muted">
            Tài khoản quản trị: <span className="font-semibold text-foreground">{adminEmail}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={buildExportUrl("orders")}
            className="inline-flex min-h-10 items-center border border-foreground px-4 py-2 text-xs font-bold uppercase hover:bg-foreground hover:text-background"
          >
            Xuất CSV Đơn hàng
          </a>
          <a
            href={buildExportUrl("reconciliation")}
            className="inline-flex min-h-10 items-center border border-foreground px-4 py-2 text-xs font-bold uppercase hover:bg-foreground hover:text-background"
          >
            Xuất CSV Đối soát COD/TT
          </a>
          <a
            href={buildExportUrl("invoices")}
            className="inline-flex min-h-10 items-center border border-foreground px-4 py-2 text-xs font-bold uppercase hover:bg-foreground hover:text-background"
          >
            Xuất CSV Hóa đơn
          </a>
        </div>
      </header>

      {/* Dashboard summary */}
      <section aria-label="Tổng quan vận hành" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div className="border border-border bg-cream p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Chờ xác nhận</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.pendingCount}</p>
        </div>
        <div className="border border-border bg-cream p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Đang xử lý</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.processingCount}</p>
        </div>
        <div className="border border-border bg-cream p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Đang giao</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.shippingCount}</p>
        </div>
        <div className="border border-border bg-cream p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Đã giao</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.completedCount}</p>
        </div>
        <div className="border border-border bg-cream p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Đã hủy</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.cancelledCount}</p>
        </div>
        <div className="border border-border bg-surface p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Chờ thanh toán</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.awaitingPaymentCount}</p>
        </div>
        <div className="border border-border bg-surface p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">COD chờ đối soát</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.codAwaitingRemittanceCount}</p>
        </div>
        <div className="border border-border bg-surface p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">Tiền thực nhận (đã XN)</p>
          <p className="mt-2 text-xl font-bold text-accent">{formatVnd(summary.actualReceivedVnd)}</p>
        </div>
        <div className="border border-border bg-surface p-4">
          <p className="text-[11px] font-bold text-foreground-muted uppercase">HĐ chưa ghi nhận</p>
          <p className="mt-2 text-2xl font-bold text-foreground">{summary.unrecordedInvoiceCount}</p>
        </div>
      </section>

      {/* Filters */}
      <section className="grid gap-3 border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-6">
        <input
          type="search"
          aria-label="Tìm mã đơn hoặc khách hàng"
          placeholder="Mã đơn / Tên / SĐT..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-h-10 border border-border bg-background px-3 text-sm lg:col-span-2"
        />
        <select
          aria-label="Lọc trạng thái đơn"
          value={orderStatus}
          onChange={(e) => setOrderStatus(e.target.value as OrderStatus | "")}
          className="min-h-10 border border-border bg-background px-3 text-sm"
        >
          <option value="">Tất cả trạng thái</option>
          {Object.entries(ORDER_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <select
          aria-label="Lọc phương thức thanh toán"
          value={paymentMethod}
          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod | "")}
          className="min-h-10 border border-border bg-background px-3 text-sm"
        >
          <option value="">Mọi phương thức</option>
          <option value="cod">COD</option>
          <option value="bank_transfer">Chuyển khoản</option>
        </select>
        <input
          type="date"
          aria-label="Từ ngày"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="min-h-10 border border-border bg-background px-3 text-sm"
        />
        <input
          type="date"
          aria-label="Đến ngày"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="min-h-10 border border-border bg-background px-3 text-sm"
        />
        <button
          type="button"
          onClick={() => void loadOrders(1)}
          disabled={loading}
          className="min-h-10 border border-foreground bg-foreground px-4 text-xs font-bold text-background uppercase hover:border-accent hover:bg-accent lg:col-span-6"
        >
          {loading ? "Đang lọc..." : "Lọc đơn hàng"}
        </button>
      </section>

      {error ? (
        <p role="alert" className="border-l-4 border-accent bg-surface px-4 py-3 text-sm text-accent">
          {error}
        </p>
      ) : null}

      {/* Order table */}
      <section className="overflow-x-auto border border-border">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-border bg-cream text-[11px] font-bold uppercase">
            <tr>
              <th className="px-4 py-3">Mã đơn</th>
              <th className="px-4 py-3">Người nhận</th>
              <th className="px-4 py-3">Tiền hàng / Ship</th>
              <th className="px-4 py-3">Tổng tiền</th>
              <th className="px-4 py-3">Thanh toán</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3">Vận chuyển / HĐ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {ordersData.items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-foreground-muted">
                  Chưa có đơn hàng nào phù hợp bộ lọc.
                </td>
              </tr>
            ) : (
              ordersData.items.map((order) => (
                <tr key={order.id} className="hover:bg-cream/50">
                  <td className="px-4 py-3 font-mono font-semibold">
                    <Link href={`/admin/orders/${order.id}`} className="underline hover:text-accent">
                      {order.orderNumber}
                    </Link>
                    <p className="text-[11px] font-normal text-foreground-muted">
                      {new Date(order.createdAt).toLocaleString("vi-VN")}
                    </p>
                  </td>
                  <td className="px-4 py-3">{order.customerName}</td>
                  <td className="px-4 py-3 text-xs">
                    {formatVnd(order.subtotalVnd)} / {formatVnd(order.shippingFeeVnd)}
                  </td>
                  <td className="px-4 py-3 font-semibold">{formatVnd(order.totalVnd)}</td>
                  <td className="px-4 py-3 text-xs">
                    {order.paymentMethod} ({order.paymentStatus})
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold">
                    {ORDER_STATUS_LABELS[order.orderStatus]}
                  </td>
                  <td className="px-4 py-3 text-xs text-foreground-muted">
                    {order.carrierName || "—"} {order.trackingNumber ? `(${order.trackingNumber})` : ""}
                    <br />
                    COD: {order.codReconciliationStatus} · HĐ: {order.invoiceStatus}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {ordersData.total > ordersData.pageSize ? (
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => void loadOrders(page - 1)}
            className="min-h-10 border border-border px-4 disabled:opacity-40"
          >
            Trang trước
          </button>
          <span>
            Trang {page} / {Math.ceil(ordersData.total / ordersData.pageSize)}
          </span>
          <button
            type="button"
            disabled={page * ordersData.pageSize >= ordersData.total || loading}
            onClick={() => void loadOrders(page + 1)}
            className="min-h-10 border border-border px-4 disabled:opacity-40"
          >
            Trang sau
          </button>
        </div>
      ) : null}
    </div>
  );
}

