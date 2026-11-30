"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { useCart } from "@/components/cart/CartProvider";
import type { OrderDTO, PaymentMethod } from "@/contracts";
import { presentCheckoutError } from "@/lib/checkout/checkout-errors";
import { postCheckout } from "@/lib/checkout/checkout-http";
import {
  composeCustomerAddress,
  createCheckoutInput,
  normalizeAddressDetail,
  type CheckoutFieldName,
  type CheckoutFormValues,
} from "@/lib/checkout/checkout-input";
import {
  getCommuneByCode,
  getProvinceByCode,
  isCommuneInProvince,
} from "@/data/vietnam-administrative-units";
import { selectCartSubtotalVnd } from "@/lib/cart/cart-selectors";
import type { CartItem } from "@/lib/cart/cart-types";
import { formatVnd } from "@/lib/storefront/product-presentation";
import type { ShippingQuote } from "@/server/services/shipping.service";

import { CheckoutForm } from "./CheckoutForm";
import { CheckoutSummary } from "./CheckoutSummary";

type SubmissionState =
  | { status: "idle" }
  | {
      status: "submitting";
      submittedItems: CartItem[];
    }
  | {
      status: "error";
      message: string;
      cartActionRecommended: boolean;
    }
  | {
      status: "uncertain";
      message: string;
      submittedItems: CartItem[];
    }
  | { status: "success"; order: OrderDTO };

const initialValues: CheckoutFormValues = {
  name: "",
  phone: "",
  email: "",
  provinceCode: "",
  communeCode: "",
  addressDetail: "",
  note: "",
  paymentMethod: "",
};

const paymentMethodLabels: Record<PaymentMethod, string> = {
  cod: "Thanh toán khi nhận hàng",
  bank_transfer: "Chuyển khoản ngân hàng",
};

const paymentStatusLabels: Record<OrderDTO["paymentStatus"], string> = {
  unpaid: "Chưa thanh toán",
  pending: "Đang chờ thanh toán",
  paid: "Đã thanh toán",
  failed: "Thanh toán chưa thành công",
  refunded: "Đã hoàn tiền",
};

function cloneCartItems(items: readonly CartItem[]): CartItem[] {
  return items.map((item) => ({
    ...item,
    image: item.image ? { ...item.image } : null,
  }));
}

type CheckoutClientProps = {
  initialShippingQuote?: ShippingQuote | null;
  orderSubmissionEnabled?: boolean;
  bankTransferEnabled?: boolean;
};

export function CheckoutClient({
  initialShippingQuote,
  orderSubmissionEnabled = true,
  bankTransferEnabled = false,
}: CheckoutClientProps) {
  const {
    items,
    isHydrated,
    pricingStatus,
    hasUnconfirmedPriceChanges,
    hasUnavailableItems,
    reconcilePrices,
    acknowledgePriceChanges,
    reconcileSubmittedItems,
  } = useCart();
  const [values, setValues] = useState<CheckoutFormValues>(initialValues);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<CheckoutFieldName, string>>
  >({});
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsError, setTermsError] = useState<string | undefined>();
  const [fetchedQuoteState, setFetchedQuoteState] = useState<{
    quoteKey: string;
    quote: ShippingQuote;
  } | null>(null);
  const [submission, setSubmission] = useState<SubmissionState>({ status: "idle" });
  const isUncertain = submission.status === "uncertain";
  const submittingRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);

  const province = getProvinceByCode(values.provinceCode);
  const commune = getCommuneByCode(values.communeCode);
  const addressDetail = normalizeAddressDetail(values.addressDetail);
  const isAddressComplete = Boolean(
    province &&
    commune &&
    isCommuneInProvince(commune.code, province.code) &&
    addressDetail &&
    items.length > 0,
  );

  const currentSubtotalVnd = Number(selectCartSubtotalVnd(items));
  const cartQuoteFingerprint = items
    .map((item) => `${item.variantId}:${item.quantity}:${item.unitPriceVndSnapshot}`)
    .sort()
    .join(",");
  const currentQuoteKey = isAddressComplete
    ? `${values.provinceCode}|${values.communeCode}|${addressDetail}|${currentSubtotalVnd}|${cartQuoteFingerprint}`
    : "";

  const shippingQuote: ShippingQuote | null =
    initialShippingQuote !== undefined
      ? initialShippingQuote
      : isAddressComplete && fetchedQuoteState?.quoteKey === currentQuoteKey
        ? fetchedQuoteState.quote
        : null;

  const isShippingValid =
    shippingQuote !== null &&
    typeof shippingQuote.amountVnd === "number" &&
    shippingQuote.amountVnd >= 0;
  const pricingBlocked =
    hasUnconfirmedPriceChanges ||
    hasUnavailableItems ||
    (initialShippingQuote === undefined && pricingStatus === "error");
  const isSubmitBlocked =
    !orderSubmissionEnabled || isUncertain || !isShippingValid || pricingBlocked;
  const submitBlockedReason = !orderSubmissionEnabled
    ? "Chức năng tiếp nhận đơn hàng trực tuyến đang trong quá trình hoàn thiện thanh toán và vận hành. Quý khách có thể kiểm tra trước phí vận chuyển và tổng thanh toán tại đây."
    : undefined;

  useEffect(() => {
    if (!isHydrated || items.length === 0 || initialShippingQuote !== undefined) {
      return;
    }
    void reconcilePrices();
  }, [isHydrated, items.length, initialShippingQuote, reconcilePrices]);

  useEffect(() => {
    if (
      initialShippingQuote !== undefined ||
      !isAddressComplete ||
      !province ||
      !commune ||
      !addressDetail
    ) {
      return;
    }
    let active = true;
    const composed = composeCustomerAddress(addressDetail, commune.name, province.name);
    fetch("/api/shipping/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: composed,
        provinceCode: province.code,
        communeCode: commune.code,
        addressDetail,
        subtotalVnd: currentSubtotalVnd,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (
          data &&
          data.status === "QUOTED" &&
          data.quote &&
          typeof data.quote.amountVnd === "number" &&
          data.quote.amountVnd >= 0
        ) {
          setFetchedQuoteState({ quoteKey: currentQuoteKey, quote: data.quote });
        } else {
          setFetchedQuoteState(null);
        }
      })
      .catch(() => {
        if (active) setFetchedQuoteState(null);
      });
    return () => {
      active = false;
    };
  }, [
    isAddressComplete,
    province,
    commune,
    addressDetail,
    currentSubtotalVnd,
    currentQuoteKey,
    initialShippingQuote,
  ]);

  useEffect(() => {
    if (submission.status === "error" || submission.status === "uncertain") {
      errorRef.current?.focus();
    }
    if (submission.status === "success") successRef.current?.focus();
  }, [submission]);

  const updateField = (field: CheckoutFieldName, value: string) => {
    setValues((current) => {
      if (field !== "provinceCode") return { ...current, [field]: value };
      return current.provinceCode === value
        ? { ...current, provinceCode: value }
        : { ...current, provinceCode: value, communeCode: "" };
    });
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[field];
      if (field === "provinceCode") delete next.communeCode;
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isHydrated || items.length === 0 || submittingRef.current) return;

    submittingRef.current = true;
    setFieldErrors({});

    if (!termsAccepted) {
      const message = "Bạn cần đồng ý với điều khoản giao dịch trước khi đặt hàng.";
      setTermsError(message);
      setSubmission({
        status: "error",
        message,
        cartActionRecommended: false,
      });
      submittingRef.current = false;
      return;
    }

    if (hasUnconfirmedPriceChanges || hasUnavailableItems || (initialShippingQuote === undefined && pricingStatus === "error")) {
      setSubmission({
        status: "error",
        message: hasUnconfirmedPriceChanges
          ? "Giá một số sản phẩm trong giỏ hàng đã thay đổi. Vui lòng xác nhận giá mới trước khi đặt hàng."
          : hasUnavailableItems
            ? "Một số sản phẩm trong giỏ hàng hiện không còn khả dụng. Vui lòng điều chỉnh giỏ hàng."
            : "Hiện chưa thể xác minh giá sản phẩm. Vui lòng thử lại trước khi đặt hàng.",
        cartActionRecommended: true,
      });
      submittingRef.current = false;
      return;
    }

    const inputResult = createCheckoutInput(values, items);
    if (!inputResult.ok) {
      setFieldErrors(inputResult.fieldErrors);
      setSubmission({
        status: "error",
        message: inputResult.summary,
        cartActionRecommended: inputResult.cartActionRecommended,
      });
      submittingRef.current = false;
      return;
    }

    if (!orderSubmissionEnabled) {
      setSubmission({
        status: "error",
        message:
          "Chức năng tiếp nhận đơn hàng trực tuyến đang trong quá trình hoàn thiện thanh toán và vận hành.",
        cartActionRecommended: false,
      });
      submittingRef.current = false;
      return;
    }

    if (!isShippingValid) {
      const message =
        "Vui lòng nhập đầy đủ địa chỉ nhận hàng để xác nhận phí vận chuyển trước khi hoàn tất đơn hàng.";
      setSubmission({
        status: "error",
        message,
        cartActionRecommended: false,
      });
      submittingRef.current = false;
      return;
    }

    const submittedItems = cloneCartItems(items);
    setSubmission({ status: "submitting", submittedItems });

    const result = await postCheckout(inputResult.input);
    if (result.ok) {
      reconcileSubmittedItems(inputResult.input.items);
      setSubmission({ status: "success", order: result.order });
      return;
    }

    const presentation = presentCheckoutError(result);
    if (result.kind === "api" && result.code === "PRICE_CHANGED") {
      void reconcilePrices();
    }
    if (result.kind === "uncertain") {
      setSubmission({
        status: "uncertain",
        message: presentation.message,
        submittedItems,
      });
      return;
    }

    setSubmission({
      status: "error",
      message: presentation.message,
      cartActionRecommended: presentation.cartActionRecommended,
    });
    submittingRef.current = false;
  };

  if (!isHydrated) {
    return (
      <section
        aria-busy="true"
        aria-labelledby="checkout-loading-title"
        className="min-h-[calc(100svh-var(--header-height))] bg-background py-16 sm:py-24"
      >
        <div className="site-shell">
          <p className="text-xs font-bold tracking-[0.24em] text-foreground-muted uppercase">
            THANH TOÁN
          </p>
          <h1
            id="checkout-loading-title"
            className="mt-4 text-2xl font-bold tracking-[-0.03em] text-foreground uppercase sm:text-4xl"
          >
            ĐANG TẢI THÔNG TIN THANH TOÁN
          </h1>
          <div className="mt-10 h-px w-full bg-border" aria-hidden="true" />
        </div>
      </section>
    );
  }

  if (submission.status === "success") {
    const { order } = submission;
    return (
      <section className="flex min-h-[calc(100svh-var(--header-height))] items-center bg-background py-16 sm:py-24">
        <div className="site-shell">
          <div className="border-y border-border bg-surface px-6 py-16 text-center sm:px-10 sm:py-24">
            <p className="text-xs font-bold tracking-[0.24em] text-foreground-muted uppercase">
              XÁC NHẬN ĐƠN HÀNG
            </p>
            <h1
              ref={successRef}
              tabIndex={-1}
              className="mx-auto mt-4 max-w-4xl text-3xl font-bold leading-tight tracking-[-0.04em] text-foreground uppercase outline-none sm:text-5xl"
            >
              ĐƠN HÀNG ĐÃ ĐƯỢC TIẾP NHẬN
            </h1>
            <dl className="mx-auto mt-9 grid max-w-2xl gap-5 border-y border-border py-7 text-left sm:grid-cols-2">
              <div>
                <dt className="text-[10px] font-bold tracking-[0.18em] text-foreground-muted uppercase">
                  MÃ ĐƠN HÀNG
                </dt>
                <dd className="mt-2 break-words text-base font-semibold text-foreground">
                  {order.orderNumber}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold tracking-[0.18em] text-foreground-muted uppercase">
                  TỔNG XÁC NHẬN
                </dt>
                <dd className="mt-2 text-xl font-semibold text-foreground">
                  {formatVnd(order.totalVnd)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold tracking-[0.18em] text-foreground-muted uppercase">
                  THANH TOÁN
                </dt>
                <dd className="mt-2 text-sm text-foreground">
                  {paymentMethodLabels[order.paymentMethod]}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold tracking-[0.18em] text-foreground-muted uppercase">
                  TRẠNG THÁI THANH TOÁN
                </dt>
                <dd className="mt-2 text-sm text-foreground">
                  {paymentStatusLabels[order.paymentStatus]}
                </dd>
              </div>
            </dl>
            {order.paymentMethod === "cod" ? (
              <p className="mx-auto mt-6 max-w-2xl text-sm text-foreground-muted">
                Số tiền cần thanh toán khi nhận hàng:{" "}
                <span className="font-semibold text-foreground">{formatVnd(order.totalVnd)}</span>
              </p>
            ) : null}
            {order.paymentMethod === "bank_transfer" && order.bankTransfer ? (
              <section
                data-bank-transfer-instructions
                className="mx-auto mt-7 max-w-2xl border border-border bg-cream px-6 py-6 text-left"
              >
                <p className="text-xs font-bold tracking-[0.18em] text-foreground uppercase">
                  THÔNG TIN CHUYỂN KHOẢN CÔNG TY (VIETQR)
                </p>
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      NGÂN HÀNG
                    </dt>
                    <dd className="mt-1 font-semibold text-foreground">
                      {order.bankTransfer.bankName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      CHỦ TÀI KHOẢN
                    </dt>
                    <dd className="mt-1 font-semibold text-foreground">
                      {order.bankTransfer.accountHolder}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      SỐ TÀI KHOẢN
                    </dt>
                    <dd className="mt-1 flex items-center gap-2 font-mono font-semibold text-foreground">
                      <span>{order.bankTransfer.accountNumber}</span>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard?.writeText(order.bankTransfer!.accountNumber)}
                        className="border border-border px-2 py-0.5 text-[10px] font-bold uppercase hover:border-foreground"
                      >
                        Sao chép
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      SỐ TIỀN CHÍNH XÁC
                    </dt>
                    <dd className="mt-1 font-semibold text-accent">
                      {formatVnd(order.bankTransfer.amountVnd)}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      NỘI DUNG CHUYỂN KHOẢN
                    </dt>
                    <dd className="mt-1 flex items-center gap-2 font-mono font-semibold text-foreground">
                      <span>{order.bankTransfer.transferReference}</span>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard?.writeText(order.bankTransfer!.transferReference)}
                        className="border border-border px-2 py-0.5 text-[10px] font-bold uppercase hover:border-foreground"
                      >
                        Sao chép
                      </button>
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                      MÃ DỮ LIỆU VIETQR (EMVCo)
                    </dt>
                    <dd className="mt-1 flex items-center gap-2 break-all font-mono text-xs text-foreground-muted">
                      <span>{order.bankTransfer.vietQrPayload}</span>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard?.writeText(order.bankTransfer!.vietQrPayload)}
                        className="shrink-0 border border-border px-2 py-0.5 text-[10px] font-bold text-foreground uppercase hover:border-foreground"
                      >
                        Sao chép QR
                      </button>
                    </dd>
                  </div>
                </dl>
              </section>
            ) : null}
            <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                href={`/tai-khoan/don-hang/${encodeURIComponent(order.orderNumber)}`}
                className="inline-flex min-h-12 items-center justify-center border border-foreground bg-foreground px-7 py-3 text-xs font-bold tracking-[0.18em] text-background uppercase"
              >
                XEM ĐƠN HÀNG
              </Link>
              <Link
                href="/san-pham"
                className="inline-flex min-h-12 items-center justify-center border border-foreground bg-foreground px-7 py-3 text-xs font-bold tracking-[0.18em] text-background uppercase transition-colors hover:border-accent hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none"
              >
                TIẾP TỤC XEM SẢN PHẨM
              </Link>
              <Link
                href="/"
                className="inline-flex min-h-12 items-center justify-center border border-foreground px-7 py-3 text-xs font-bold tracking-[0.18em] text-foreground uppercase transition-colors hover:bg-foreground hover:text-background focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none"
              >
                VỀ TRANG CHỦ
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const keepsSubmittedView =
    submission.status === "submitting" || submission.status === "uncertain";
  if (items.length === 0 && !keepsSubmittedView) {
    return (
      <section className="flex min-h-[calc(100svh-var(--header-height))] items-center bg-background py-16">
        <div className="site-shell">
          <div className="border-y border-border bg-surface px-6 py-20 text-center sm:px-10 sm:py-28">
            <p className="text-xs font-bold tracking-[0.24em] text-foreground-muted uppercase">
              THANH TOÁN
            </p>
            <h1 className="mx-auto mt-4 max-w-3xl text-3xl font-bold leading-tight tracking-[-0.04em] text-foreground uppercase sm:text-5xl">
              GIỎ HÀNG CỦA BẠN ĐANG TRỐNG
            </h1>
            <Link
              href="/san-pham"
              className="mt-8 inline-flex min-h-12 items-center justify-center border border-foreground px-7 py-3.5 text-xs font-bold tracking-[0.18em] text-foreground uppercase transition-colors hover:bg-foreground hover:text-background focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none"
            >
              KHÁM PHÁ SẢN PHẨM
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const summaryItems = keepsSubmittedView ? submission.submittedItems : items;
  const isSubmitting = submission.status === "submitting";
  const errorMessage =
    submission.status === "error" || submission.status === "uncertain"
      ? submission.message
      : null;

  return (
    <article className="overflow-x-clip bg-background py-12 sm:py-16 lg:py-20">
      <div className="site-shell">
        <header className="border-b border-border pb-8 sm:pb-10">
          <p className="flex items-center gap-3 text-xs font-bold tracking-[0.24em] text-foreground-muted uppercase">
            <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
            THANH TOÁN
          </p>
          <h1 className="mt-4 max-w-4xl text-[clamp(2.25rem,5vw,4.5rem)] font-bold leading-[0.95] tracking-[-0.045em] text-foreground uppercase">
            HOÀN TẤT ĐƠN HÀNG
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-foreground-muted sm:text-lg">
            Thông tin sản phẩm, giá và khả năng đáp ứng sẽ được máy chủ xác nhận khi bạn đặt hàng.
          </p>
        </header>

        <div className="mt-8 grid grid-cols-1 gap-10 lg:mt-10 lg:grid-cols-12 lg:gap-12 xl:gap-16">
          <section className="lg:col-span-7">
            {hasUnconfirmedPriceChanges ? (
              <aside
                role="status"
                aria-live="polite"
                className="mb-8 border-l-4 border-accent bg-cream px-5 py-5"
              >
                <p className="text-sm font-bold text-foreground">
                  Giá một số sản phẩm trong giỏ hàng đã được cập nhật. Vui lòng kiểm tra lại tổng tiền và xác nhận trước khi đặt hàng.
                </p>
                <button
                  type="button"
                  onClick={acknowledgePriceChanges}
                  className="mt-3 inline-flex min-h-10 items-center border border-foreground bg-foreground px-4 py-2 text-xs font-bold tracking-[0.16em] text-background uppercase hover:border-accent hover:bg-accent"
                >
                  XÁC NHẬN GIÁ MỚI
                </button>
              </aside>
            ) : null}

            {initialShippingQuote === undefined && pricingStatus === "error" ? (
              <aside
                role="alert"
                className="mb-8 flex flex-wrap items-center justify-between gap-4 border-l-4 border-accent bg-surface px-5 py-4"
              >
                <p className="text-sm font-medium text-foreground">
                  Hiện chưa thể xác minh giá sản phẩm. Vui lòng thử lại trước khi đặt hàng.
                </p>
                <button
                  type="button"
                  onClick={() => void reconcilePrices()}
                  className="inline-flex min-h-10 items-center border border-foreground px-4 py-2 text-xs font-bold tracking-[0.14em] text-foreground uppercase hover:bg-foreground hover:text-background"
                >
                  THỬ LẠI
                </button>
              </aside>
            ) : null}

            {errorMessage ? (
              <div
                ref={errorRef}
                tabIndex={-1}
                role="alert"
                aria-live="assertive"
                data-checkout-error
                className="mb-8 border-l-4 border-accent bg-surface px-5 py-5 outline-none"
              >
                <h2 className="text-sm font-bold tracking-[0.12em] text-foreground uppercase">
                  {isUncertain ? "CHƯA THỂ XÁC NHẬN ĐƠN HÀNG" : "VUI LÒNG KIỂM TRA LẠI"}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-foreground-muted">
                  {errorMessage}
                </p>
                {submission.status === "error" && submission.cartActionRecommended ? (
                  <Link
                    href="/gio-hang"
                    className="mt-4 inline-flex min-h-11 items-center text-xs font-bold tracking-[0.16em] text-foreground underline decoration-border underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    QUAY LẠI GIỎ HÀNG
                  </Link>
                ) : null}
                {submission.status === "error" && errorMessage.includes("Phiên đăng nhập") ? (
                  <Link
                    href="/tai-khoan/dang-nhap?returnTo=%2Fthanh-toan"
                    className="mt-4 inline-flex min-h-11 items-center text-xs font-bold tracking-[0.16em] underline"
                  >
                    ĐĂNG NHẬP LẠI
                  </Link>
                ) : null}
              </div>
            ) : null}

            <form noValidate onSubmit={handleSubmit} aria-busy={isSubmitting}>
              <CheckoutForm
                values={values}
                fieldErrors={fieldErrors}
                isSubmitting={isSubmitting}
                submitBlocked={isSubmitBlocked}
                submitBlockedReason={submitBlockedReason}
                bankTransferEnabled={bankTransferEnabled}
                termsAccepted={termsAccepted}
                termsError={termsError}
                onChange={updateField}
                onTermsChange={(accepted) => {
                  setTermsAccepted(accepted);
                  if (accepted) setTermsError(undefined);
                }}
              />
            </form>
          </section>
          <div className="lg:col-span-5">
            <CheckoutSummary
              items={summaryItems}
              shippingFeeVnd={shippingQuote?.amountVnd ?? null}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
