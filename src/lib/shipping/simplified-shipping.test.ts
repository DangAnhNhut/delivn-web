import { describe, expect, it } from "vitest";

import {
  calculateSimplifiedShipping,
  FREE_SHIPPING_THRESHOLD_VND,
  STANDARD_SHIPPING_FEE_VND,
} from "./simplified-shipping";

describe("calculateSimplifiedShipping", () => {
  it("returns 0 VND free shipping when subtotal is below 1.000.000 VND", () => {
    const res = calculateSimplifiedShipping(999_999);
    expect(res.amountVnd).toBe(0);
    expect(res.isFreeShipping).toBe(true);
    expect(res.label).toBe("Miễn phí vận chuyển");
    expect(res.note).not.toMatch(/phụ thu/i);
  });

  it("returns 25.000 VND shipping fee when subtotal is exactly 1.000.000 VND", () => {
    const res = calculateSimplifiedShipping(FREE_SHIPPING_THRESHOLD_VND);
    expect(res.amountVnd).toBe(STANDARD_SHIPPING_FEE_VND);
    expect(res.isFreeShipping).toBe(false);
    expect(res.label).toBe("Phí vận chuyển");
    expect(res.note).not.toMatch(/phụ thu/i);
  });

  it("returns 25.000 VND shipping fee when subtotal is above 1.000.000 VND", () => {
    const res = calculateSimplifiedShipping(1_021_000);
    expect(res.amountVnd).toBe(25_000);
    expect(res.isFreeShipping).toBe(false);
    expect(res.label).toBe("Phí vận chuyển");
    expect(res.note).not.toMatch(/phụ thu/i);
  });
});

