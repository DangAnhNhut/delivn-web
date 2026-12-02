"use client";

import Link from "next/link";
import { useState } from "react";

import type {
  AdminOrderDetailDTO,
  InvoiceStatus,
  OrderStatus,
} from "@/contracts";
import { formatVnd } from "@/lib/storefront/product-presentation";

const NEXT_STATUS: Partial<Record<OrderStatus, { to: OrderStatus; label: string }>> = {
  pending: { to: "confirmed", label: "Xác nhận đơn hàng" },
  confirmed: { to: "preparing", label: "Chuyển sang Đang chuẩn bị" },
  preparing: { to: "shipping", label: "Bàn giao vận chuyển" },
  shipping: { to: "completed", label: "Đánh dấu Đã giao hàng" },
};

export function AdminOrderDetailClient({
  initialOrder,
}: {
  initialOrder: AdminOrderDetailDTO;
}) {
  const [order, setOrder] = useState(initialOrder);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Payment confirmation
  const [actualReceived, setActualReceived] = useState(String(order.totalVnd));
  const [paymentRef, setPaymentRef] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [confirmPayStep, setConfirmPayStep] = useState(false);

  // Shipping
  const [carrierName, setCarrierName] = useState(order.fulfillment.carrierName ?? "");
  const [trackingNumber, setTrackingNumber] = useState(order.fulfillment.trackingNumber ?? "");
  const [trackingUrl, setTrackingUrl] = useState(order.fulfillment.trackingUrl ?? "");
  const [shippingNote, setShippingNote] = useState(order.fulfillment.shippingNote ?? "");

  // COD reconciliation
  const [codCollected, setCodCollected] = useState(
    String(order.fulfillment.codCollectedAmountVnd ?? order.totalVnd),
  );
  const [codRemitted, setCodRemitted] = useState(
    String(order.fulfillment.codRemittedAmountVnd ?? order.totalVnd),
  );
  const [actualCarrierCost, setActualCarrierCost] = useState(
    order.fulfillment.actualCarrierShippingCostVnd !== null
      ? String(order.fulfillment.actualCarrierShippingCostVnd)
      : "",
  );
  const [deductions, setDeductions] = useState(
    order.fulfillment.verifiedDeductionsVnd !== null
      ? String(order.fulfillment.verifiedDeductionsVnd)
      : "",
  );
  const [remittanceRef, setRemittanceRef] = useState(
    order.fulfillment.codRemittanceReference ?? "",
  );

  // Cancel & Refund
  const [cancelReason, setCancelReason] = useState("");
  const [refundAmount, setRefundAmount] = useState(
    String(order.fulfillment.refundAmountVnd ?? order.totalVnd),
  );
  const [refundRef, setRefundRef] = useState("");

  // Invoice
  const [invoiceStatus, setInvoiceStatus] = useState<InvoiceStatus>(
    order.fulfillment.invoiceStatus,
  );
  const [invoiceNumber, setInvoiceNumber] = useState(order.fulfillment.invoiceNumber ?? "");
  const [invoiceSeries, setInvoiceSeries] = useState(order.fulfillment.invoiceSeries ?? "");
  const [invoiceIssueDate, setInvoiceIssueDate] = useState(
    order.fulfillment.invoiceIssueDate ?? "",
  );
  const [invoiceProviderRef, setInvoiceProviderRef] = useState(
    order.fulfillment.invoiceProviderRef ?? "",
  );
  const [invoiceAmount, setInvoiceAmount] = useState(
    order.fulfillment.invoiceAmountVnd !== null
      ? String(order.fulfillment.invoiceAmountVnd)
      : String(order.totalVnd),
  );
  const [invoiceAdjustmentRef, setInvoiceAdjustmentRef] = useState(
    order.fulfillment.invoiceAdjustmentRef ?? "",
  );
  const [invoiceNote, setInvoiceNote] = useState(order.fulfillment.invoiceNote ?? "");

  async function runAction(payload: Record<string, unknown>, successText: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || "Thao tác thất bại.");
      }
      setOrder(data);
      setMessage(successText);
      setConfirmPayStep(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Đã xảy ra lỗi.");
    } finally {
      setBusy(false);
    }
  }

  const nextStep = NEXT_STATUS[order.orderStatus];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
        <div>
          <Link href="/admin" className="text-xs font-bold uppercase text-foreground-muted underline">
            ← Quay lại danh sách đơn hàng
          </Link>
          <h1 className="mt-2 text-3xl font-bold uppercase">{order.orderNumber}</h1>
          <p className="mt-1 text-sm text-foreground-muted">
            Trạng thái: <span className="font-semibold text-foreground">{order.orderStatus}</span> ·
            Thanh toán: <span className="font-semibold text-foreground">{order.paymentMethod} ({order.paymentStatus})</span>
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          {nextStep ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  { action: "transition_status", toStatus: nextStep.to },
                  `Đã chuyển trạng thái đơn hàng sang ${nextStep.to}.`,
                )
              }
              className="min-h-11 border border-foreground bg-foreground px-5 py-2 text-xs font-bold text-background uppercase hover:border-accent hover:bg-accent disabled:opacity-50"
            >
              {nextStep.label}
            </button>
          ) : null}
        </div>
      </div>

      {message ? (
        <p role="status" className="border-l-4 border-foreground bg-cream px-4 py-3 text-sm font-medium">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="border-l-4 border-accent bg-surface px-4 py-3 text-sm font-medium text-accent">
          {error}
        </p>
      ) : null}

      {/* Customer & Line Items */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="border border-border bg-cream p-5">
          <h2 className="text-xs font-bold uppercase tracking-[0.16em]">Thông tin người nhận</h2>
          <dl className="mt-3 space-y-1 text-sm">
            <div><dt className="inline font-semibold">Tên: </dt><dd className="inline">{order.customer.name}</dd></div>
            <div><dt className="inline font-semibold">SĐT: </dt><dd className="inline">{order.customer.phone}</dd></div>
            {order.customer.email ? (
              <div><dt className="inline font-semibold">Email: </dt><dd className="inline">{order.customer.email}</dd></div>
            ) : null}
            <div><dt className="inline font-semibold">Địa chỉ: </dt><dd className="inline">{order.customer.address}</dd></div>
            {order.customer.note ? (
              <div><dt className="inline font-semibold">Ghi chú: </dt><dd className="inline">{order.customer.note}</dd></div>
            ) : null}
          </dl>
        </div>

        <div className="border border-border bg-cream p-5">
          <h2 className="text-xs font-bold uppercase tracking-[0.16em]">Sản phẩm &amp; Giá snapshot</h2>
          <ul className="mt-3 divide-y divide-border text-sm">
            {order.items.map((item) => (
              <li key={item.variantId} className="flex justify-between gap-4 py-2">
                <span>
                  {item.productName} ({item.variantName} · {item.sku}) × {item.quantity} @ {formatVnd(item.unitPriceVnd)}
                </span>
                <span className="font-semibold">{formatVnd(item.lineTotalVnd)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t border-border pt-3 text-sm space-y-1">
            <div className="flex justify-between"><span>Tạm tính</span><span>{formatVnd(order.subtotalVnd)}</span></div>
            <div className="flex justify-between"><span>Phí vận chuyển</span><span>{formatVnd(order.shippingFeeVnd)}</span></div>
            <div className="flex justify-between font-bold text-base"><span>Tổng đơn</span><span className="text-accent">{formatVnd(order.totalVnd)}</span></div>
          </div>
        </div>
      </section>

      {/* Manual Payment Confirmation */}
      <section className="border border-border p-5 space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
          Xác nhận thanh toán thủ công
        </h2>
        {order.paymentConfirmation ? (
          <dl className="grid gap-3 bg-cream p-4 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-foreground-muted">Thực nhận</dt><dd className="font-semibold">{formatVnd(order.paymentConfirmation.actualReceivedVnd)}</dd></div>
            <div><dt className="text-xs text-foreground-muted">Mã tham chiếu</dt><dd className="font-mono">{order.paymentConfirmation.paymentReference || "—"}</dd></div>
            <div><dt className="text-xs text-foreground-muted">Thời gian XN</dt><dd>{new Date(order.paymentConfirmation.confirmedAt).toLocaleString("vi-VN")}</dd></div>
            <div><dt className="text-xs text-foreground-muted">Người XN (ID)</dt><dd className="font-mono text-xs">{order.paymentConfirmation.confirmedByUserId}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-foreground-muted">Ghi chú</dt><dd>{order.paymentConfirmation.note || "—"}</dd></div>
          </dl>
        ) : order.orderStatus === "cancelled" ? (
          <p className="text-sm text-foreground-muted">Đơn đã hủy — không thể xác nhận thanh toán.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold">
              Số tiền thực nhận (VND)
              <input
                type="number"
                value={actualReceived}
                onChange={(e) => setActualReceived(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Mã tham chiếu giao dịch
              <input
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Ghi chú
              <input
                type="text"
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <div className="sm:col-span-3 flex flex-wrap gap-3">
              {!confirmPayStep ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmPayStep(true)}
                  className="min-h-10 border border-foreground bg-foreground px-4 text-xs font-bold text-background uppercase"
                >
                  Xác nhận đã nhận tiền
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        {
                          action: "confirm_payment",
                          expectedAmountVnd: order.totalVnd,
                          actualReceivedVnd: Number(actualReceived),
                          paymentReference: paymentRef || undefined,
                          note: paymentNote || undefined,
                        },
                        "Đã ghi nhận xác nhận thanh toán thủ công.",
                      )
                    }
                    className="min-h-10 border border-accent bg-accent px-4 text-xs font-bold text-background uppercase"
                  >
                    Xác nhận chính thức ({formatVnd(Number(actualReceived) || 0)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPayStep(false)}
                    className="min-h-10 border border-border px-4 text-xs font-bold uppercase"
                  >
                    Hủy bước
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Shipping & Tracking */}
      <section className="border border-border p-5 space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
          Giao nhận &amp; Mã vận đơn thủ công
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold">
            Đơn vị vận chuyển
            <input
              type="text"
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold">
            Mã vận đơn
            <input
              type="text"
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold">
            Link tra cứu (HTTPS)
            <input
              type="url"
              value={trackingUrl}
              onChange={(e) => setTrackingUrl(e.target.value)}
              placeholder="https://..."
              className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold">
            Ghi chú vận hành nội bộ
            <input
              type="text"
              value={shippingNote}
              onChange={(e) => setShippingNote(e.target.value)}
              className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void runAction(
              {
                action: "update_shipping",
                carrierName: carrierName || null,
                trackingNumber: trackingNumber || null,
                trackingUrl: trackingUrl || null,
                shippingNote: shippingNote || null,
              },
              "Đã cập nhật thông tin vận chuyển.",
            )
          }
          className="min-h-10 border border-foreground px-4 text-xs font-bold uppercase hover:bg-foreground hover:text-background"
        >
          Lưu thông tin vận chuyển
        </button>
      </section>

      {/* COD Collection & Remittance */}
      {order.paymentMethod === "cod" ? (
        <section className="border border-border p-5 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
            Đối soát COD ({order.fulfillment.codReconciliationStatus})
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold">
              COD khách đã trả đơn vị VC (VND)
              <input
                type="number"
                value={codCollected}
                onChange={(e) => setCodCollected(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={busy || order.fulfillment.codReconciliationStatus === "remitted"}
                onClick={() =>
                  void runAction(
                    {
                      action: "record_cod_collection",
                      collectedAmountVnd: Number(codCollected),
                    },
                    "Đã ghi nhận COD đơn vị vận chuyển thu hộ.",
                  )
                }
                className="min-h-10 border border-foreground px-4 text-xs font-bold uppercase disabled:opacity-40"
              >
                Ghi nhận đã thu hộ COD
              </button>
            </div>
          </div>

          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-4">
            <label className="text-xs font-semibold">
              Tiền thực nhận về công ty (VND)
              <input
                type="number"
                value={codRemitted}
                onChange={(e) => setCodRemitted(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Phí VC thực tế (VND)
              <input
                type="number"
                value={actualCarrierCost}
                onChange={(e) => setActualCarrierCost(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Khấu trừ xác minh (VND)
              <input
                type="number"
                value={deductions}
                onChange={(e) => setDeductions(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Mã đối soát chuyển tiền
              <input
                type="text"
                value={remittanceRef}
                onChange={(e) => setRemittanceRef(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <div className="sm:col-span-4">
              <button
                type="button"
                disabled={busy || order.fulfillment.codReconciliationStatus === "remitted"}
                onClick={() =>
                  void runAction(
                    {
                      action: "record_cod_remittance",
                      remittedAmountVnd: Number(codRemitted),
                      actualCarrierShippingCostVnd: actualCarrierCost ? Number(actualCarrierCost) : null,
                      verifiedDeductionsVnd: deductions ? Number(deductions) : null,
                      remittanceReference: remittanceRef,
                    },
                    "Đã ghi nhận đối soát COD chuyển về công ty.",
                  )
                }
                className="min-h-10 border border-foreground bg-foreground px-4 text-xs font-bold text-background uppercase disabled:opacity-40"
              >
                Ghi nhận tiền COD về công ty
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Invoice Reference */}
      <section className="border border-border p-5 space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
          Hóa đơn điện tử &amp; Chứng từ (độc lập thanh toán)
        </h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-xs font-semibold">
            Trạng thái hóa đơn
            <select
              value={invoiceStatus}
              onChange={(e) => setInvoiceStatus(e.target.value as InvoiceStatus)}
              className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
            >
              <option value="not_recorded">Chưa ghi nhận</option>
              <option value="pending">Đang chờ lập</option>
              <option value="issued">Đã phát hành</option>
              <option value="adjusted">Đã điều chỉnh</option>
              <option value="replaced">Đã thay thế</option>
            </select>
          </label>
          <label className="text-xs font-semibold">
            Số hóa đơn
            <input type="text" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Ký hiệu hóa đơn
            <input type="text" value={invoiceSeries} onChange={(e) => setInvoiceSeries(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Ngày phát hành
            <input type="date" value={invoiceIssueDate} onChange={(e) => setInvoiceIssueDate(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Mã tra cứu NCC HĐĐT
            <input type="text" value={invoiceProviderRef} onChange={(e) => setInvoiceProviderRef(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Số tiền trên HĐ (VND)
            <input type="number" value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Tham chiếu ĐC/Thay thế
            <input type="text" value={invoiceAdjustmentRef} onChange={(e) => setInvoiceAdjustmentRef(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
          <label className="text-xs font-semibold">
            Ghi chú nội bộ
            <input type="text" value={invoiceNote} onChange={(e) => setInvoiceNote(e.target.value)} className="mt-1 min-h-10 w-full border border-border px-3 text-sm" />
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void runAction(
              {
                action: "update_invoice",
                invoiceStatus,
                invoiceNumber: invoiceNumber || null,
                invoiceSeries: invoiceSeries || null,
                invoiceIssueDate: invoiceIssueDate || null,
                invoiceProviderRef: invoiceProviderRef || null,
                invoiceAmountVnd: invoiceAmount ? Number(invoiceAmount) : null,
                invoiceAdjustmentRef: invoiceAdjustmentRef || null,
                invoiceNote: invoiceNote || null,
              },
              "Đã cập nhật thông tin hóa đơn.",
            )
          }
          className="min-h-10 border border-foreground px-4 text-xs font-bold uppercase hover:bg-foreground hover:text-background"
        >
          Lưu tham chiếu hóa đơn
        </button>
      </section>

      {/* Cancel & Refund */}
      <section className="border border-border p-5 space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
          Hủy đơn &amp; Ghi nhận hoàn tiền
        </h2>
        {order.orderStatus !== "cancelled" && order.orderStatus !== "completed" ? (
          <div className="flex flex-wrap gap-3">
            <input
              type="text"
              placeholder="Lý do hủy đơn..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="min-h-10 flex-1 border border-border px-3 text-sm"
            />
            <button
              type="button"
              disabled={busy || !cancelReason.trim()}
              onClick={() =>
                void runAction(
                  { action: "cancel_order", reason: cancelReason.trim() },
                  "Đã hủy đơn hàng và giải phóng tồn kho đặt trước (nếu có).",
                )
              }
              className="min-h-10 border border-accent px-4 text-xs font-bold text-accent uppercase disabled:opacity-40"
            >
              Hủy đơn hàng
            </button>
          </div>
        ) : null}

        {order.orderStatus === "cancelled" && order.paymentStatus === "paid" ? (
          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-3">
            <label className="text-xs font-semibold">
              Số tiền hoàn (tối đa {formatVnd(order.totalVnd)})
              <input
                type="number"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <label className="text-xs font-semibold">
              Mã tham chiếu hoàn tiền
              <input
                type="text"
                value={refundRef}
                onChange={(e) => setRefundRef(e.target.value)}
                className="mt-1 min-h-10 w-full border border-border px-3 text-sm"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={busy || !refundRef.trim()}
                onClick={() =>
                  void runAction(
                    {
                      action: "record_refund",
                      refundAmountVnd: Number(refundAmount),
                      refundReference: refundRef.trim(),
                    },
                    "Đã ghi nhận hoàn tiền thủ công.",
                  )
                }
                className="min-h-10 border border-foreground bg-foreground px-4 text-xs font-bold text-background uppercase disabled:opacity-40"
              >
                Ghi nhận đã hoàn tiền
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Audit History */}
      <section className="border border-border p-5">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em]">
          Lịch sử thao tác quản trị (Append-Only)
        </h2>
        <ul className="mt-4 divide-y divide-border text-xs">
          {order.auditLogs.length === 0 ? (
            <li className="py-3 text-foreground-muted">Chưa có thao tác quản trị nào.</li>
          ) : (
            order.auditLogs.map((log) => (
              <li key={log.id} className="py-2.5">
                <span className="font-bold">{log.action}</span> ·{" "}
                <span className="font-mono">{log.actorUserId}</span> ·{" "}
                <span>{new Date(log.createdAt).toLocaleString("vi-VN")}</span>
                {log.reason ? <p className="mt-0.5 text-foreground-muted">Lý do/Ghi chú: {log.reason}</p> : null}
              </li>
            ))
          )}
        </ul>
      </section>
    </div>
  );
}

