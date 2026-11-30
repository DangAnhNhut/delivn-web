import { describe, expect, it } from "vitest";

import { MAX_QUANTITY_PER_VARIANT } from "@/contracts";
import { checkoutSchema as sharedCheckoutSchema } from "@/contracts/checkout-schema";

import { checkoutSchema } from "./checkout.schema";

const validInput = {
  customer: {
    name: " Nguyễn Văn A ",
    phone: "+84 (912) 345-678",
    email: " CUSTOMER@EXAMPLE.COM ",
    address: " 123 Đường Cà Phê ",
    note: "  Giao buổi sáng  ",
  },
  paymentMethod: "cod",
  expectedSubtotalVnd: 173_000,
  items: [
    {
      variantId: "00000000-0000-4000-8000-000000000001",
      quantity: 1,
      expectedUnitPriceVnd: 173_000,
    },
  ],
};

describe("checkoutSchema", () => {
  it("keeps the server compatibility export identical to the browser-safe schema", () => {
    expect(checkoutSchema.parse(validInput)).toEqual(sharedCheckoutSchema.parse(validInput));

    const invalid = {
      ...validInput,
      customer: { ...validInput.customer, phone: "abc" },
    };
    expect(checkoutSchema.safeParse(invalid).success).toBe(false);
    expect(sharedCheckoutSchema.safeParse(invalid).success).toBe(false);
  });

  it("normalizes practical customer strings", () => {
    const result = checkoutSchema.parse(validInput);
    expect(result.customer).toEqual({
      name: "Nguyễn Văn A",
      phone: "+84912345678",
      email: "customer@example.com",
      address: "123 Đường Cà Phê",
      note: "Giao buổi sáng",
    });
  });

  it("turns empty optional fields into undefined", () => {
    const result = checkoutSchema.parse({
      ...validInput,
      customer: { ...validInput.customer, email: "  ", note: "" },
    });
    expect(result.customer.email).toBeUndefined();
    expect(result.customer.note).toBeUndefined();
  });

  it.each([
    [{ ...validInput, items: [] }, "empty items"],
    [{ ...validInput, items: [{ variantId: "bad", quantity: 1, expectedUnitPriceVnd: 173_000 }] }, "invalid UUID"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 0, expectedUnitPriceVnd: 173_000 }] }, "zero"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 1.5, expectedUnitPriceVnd: 173_000 }] }, "fractional"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 21, expectedUnitPriceVnd: 173_000 }] }, "oversized"],
    [{ ...validInput, paymentMethod: "card" }, "unsupported payment"],
    [{ ...validInput, customer: { ...validInput.customer, phone: "abc" } }, "invalid phone"],
    [{ ...validInput, expectedSubtotalVnd: undefined }, "missing expectedSubtotalVnd"],
    [{ ...validInput, expectedSubtotalVnd: -1 }, "negative expectedSubtotalVnd"],
    [{ ...validInput, expectedSubtotalVnd: 1.5 }, "fractional expectedSubtotalVnd"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 1 }] }, "missing expectedUnitPriceVnd"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 1, expectedUnitPriceVnd: -10 }] }, "negative expectedUnitPriceVnd"],
    [{ ...validInput, items: [{ variantId: validInput.items[0].variantId, quantity: 1, expectedUnitPriceVnd: 100.5 }] }, "fractional expectedUnitPriceVnd"],
  ] as Array<[unknown, string]>)("rejects %s (%s)", (input) => {
    expect(checkoutSchema.safeParse(input).success).toBe(false);
  });

  it("rejects more than 50 submitted entries", () => {
    const items = Array.from({ length: 51 }, (_, index) => ({
      variantId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      quantity: 1,
      expectedUnitPriceVnd: 173_000,
    }));
    expect(checkoutSchema.safeParse({ ...validInput, items }).success).toBe(false);
  });

  it("uses the shared per-variant quantity boundary", () => {
    const variantId = validInput.items[0].variantId;

    expect(
      checkoutSchema.safeParse({
        ...validInput,
        items: [{ variantId, quantity: MAX_QUANTITY_PER_VARIANT, expectedUnitPriceVnd: 173_000 }],
      }).success,
    ).toBe(true);
    expect(
      checkoutSchema.safeParse({
        ...validInput,
        items: [{ variantId, quantity: MAX_QUANTITY_PER_VARIANT + 1, expectedUnitPriceVnd: 173_000 }],
      }).success,
    ).toBe(false);
  });
});
