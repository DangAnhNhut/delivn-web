import { ShippingTruckIcon } from "@/components/shipping/ShippingTruckIcon";
import type { CartItem } from "@/lib/cart/cart-types";
import {
  selectCartLineTotalVnd,
  selectCartSubtotalVnd,
} from "@/lib/cart/cart-selectors";
import { formatVnd } from "@/lib/storefront/product-presentation";

type CheckoutSummaryProps = {
  items: readonly CartItem[];
  shippingFeeVnd?: number | null;
};

export function CheckoutSummary({ items, shippingFeeVnd }: CheckoutSummaryProps) {
  const subtotal = selectCartSubtotalVnd(items);
  const isShippingQuoted = typeof shippingFeeVnd === "number" && shippingFeeVnd >= 0;
  const isFreeShipping = isShippingQuoted && shippingFeeVnd === 0;
  const totalPayable = isShippingQuoted ? subtotal + BigInt(shippingFeeVnd) : null;

  return (
    <aside aria-labelledby="checkout-summary-title">
      <div className="border-y border-border bg-cream px-6 py-8 sm:px-8 lg:sticky lg:top-[calc(var(--header-height)+2.5rem)]">
        <p className="flex items-center gap-3 text-[10px] font-bold tracking-[0.2em] text-foreground-muted uppercase">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
          CÀ PHÊ DELIVN
        </p>
        <h2
          id="checkout-summary-title"
          className="mt-3 text-2xl font-bold leading-tight tracking-[-0.025em] text-foreground uppercase sm:text-3xl"
        >
          ĐƠN HÀNG CỦA BẠN
        </h2>

        <ul className="mt-6 divide-y divide-border border-y border-border">
          {items.map((item) => (
            <li key={item.variantId} className="flex min-w-0 justify-between gap-5 py-5">
              <div className="min-w-0">
                <p className="break-words text-sm font-bold leading-snug text-foreground uppercase">
                  {item.productName}
                </p>
                <p className="mt-1 text-xs text-foreground-muted">
                  {item.variantLabel} · Số lượng {item.quantity}
                </p>
              </div>
              <p className="shrink-0 text-sm font-semibold text-foreground">
                {formatVnd(selectCartLineTotalVnd(item))}
              </p>
            </li>
          ))}
        </ul>

        {/* Subtotal line */}
        <div className="mt-6 flex items-baseline justify-between gap-4">
          <p className="text-[10px] font-bold tracking-[0.16em] text-foreground uppercase">
            TẠM TÍNH THAM KHẢO
          </p>
          <p className="text-xl font-semibold text-foreground">
            {formatVnd(subtotal)}
          </p>
        </div>

        {/* Shipping line */}
        <div className="mt-4 border-t border-border/60 pt-4">
          <div className="flex items-baseline justify-between gap-4">
            <p className="text-[10px] font-bold tracking-[0.16em] text-foreground uppercase">
              PHÍ VẬN CHUYỂN
            </p>
            {isFreeShipping ? (
              <p className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-accent">
                <ShippingTruckIcon className="size-4 shrink-0" />
                <span>Miễn phí vận chuyển</span>
              </p>
            ) : (
              <p
                className={`text-xs font-semibold tracking-[0.08em] uppercase ${
                  isShippingQuoted ? "text-foreground font-mono" : "text-foreground-muted"
                }`}
              >
                {isShippingQuoted ? `+${formatVnd(shippingFeeVnd)}` : "Chưa xác định"}
              </p>
            )}
          </div>
          {isFreeShipping ? (
            <p className="mt-1.5 text-xs text-foreground-muted">
              Đơn hàng của bạn được miễn phí vận chuyển.
            </p>
          ) : null}
        </div>

        {/* Total line (only authoritative when shipping is quoted) */}
        {isShippingQuoted ? (
          <div className="mt-4 flex items-baseline justify-between gap-4 border-t border-border pt-4">
            <p className="text-xs font-bold tracking-[0.18em] text-foreground uppercase">
              TỔNG THANH TOÁN
            </p>
            <p className="text-2xl font-bold tracking-tight text-accent">
              {formatVnd(totalPayable!)}
            </p>
          </div>
        ) : (
          <p className="mt-3 text-xs leading-relaxed text-foreground-muted">
            Vui lòng nhập đầy đủ địa chỉ nhận hàng để xác nhận phí vận chuyển và tổng thanh toán.
          </p>
        )}

        <p className="mt-5 border-t border-border pt-5 text-xs leading-relaxed text-foreground-muted">
          Giao hàng toàn quốc (TP.HCM 2–3 ngày, Hà Nội 4–7 ngày; khu vực khác xác nhận khi xử lý đơn). Giá sản phẩm là giá bán cuối cùng đã bao gồm thuế giá trị gia tăng (VAT).
        </p>
      </div>
    </aside>
  );
}
