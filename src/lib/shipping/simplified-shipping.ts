export const FREE_SHIPPING_THRESHOLD_VND = 1_000_000;
export const STANDARD_SHIPPING_FEE_VND = 25_000;

export type SimplifiedShippingCalculation = Readonly<{
  amountVnd: number;
  isFreeShipping: boolean;
  label: string;
  note: string;
}>;

export function calculateSimplifiedShipping(
  subtotalVnd: number,
): SimplifiedShippingCalculation {
  if (subtotalVnd < FREE_SHIPPING_THRESHOLD_VND) {
    return {
      amountVnd: 0,
      isFreeShipping: true,
      label: "Miễn phí vận chuyển",
      note: "Đơn hàng của bạn được miễn phí vận chuyển.",
    };
  }

  return {
    amountVnd: STANDARD_SHIPPING_FEE_VND,
    isFreeShipping: false,
    label: "Phí vận chuyển",
    note: "DELIVN giao hàng toàn quốc (TP.HCM: 2–3 ngày, Hà Nội: 4–7 ngày).",
  };
}

