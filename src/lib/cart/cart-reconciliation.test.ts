import { describe, expect, it } from "vitest";

import type { ProductDTO } from "@/contracts";
import {
  acknowledgeCartPriceChanges,
  hasUnconfirmedPriceChanges,
  hasUnavailableCartItems,
  reconcileCartWithProducts,
} from "./cart-reconciliation";
import { selectCartSubtotalVnd } from "./cart-selectors";
import { parseCartStorage, serializeCart } from "./cart-storage";
import type { CartItem } from "./cart-types";

const catalog: ProductDTO[] = [
  {
    id: "ef5b3fba-55ff-4c31-b0d6-3f8bb3935dff",
    slug: "ca-phe-hat-rang-espresso",
    name: "CÀ PHÊ HẠT RANG ESPRESSO",
    shortName: "Hạt Rang",
    description: "Espresso",
    category: "espresso",
    featured: false,
    media: [],
    variants: [
      {
        id: "a8af31ae-2b03-4050-9511-54bfa7ae0546",
        sku: "DELIVN-ESPRESSO-250",
        label: "250g",
        weightGrams: 250,
        priceVnd: 173_000,
        compareAtPriceVnd: null,
        inStock: true,
      },
      {
        id: "cbc454dd-486f-49ac-8fe9-ae462ddefd15",
        sku: "DELIVN-ESPRESSO-500",
        label: "500g",
        weightGrams: 500,
        priceVnd: 345_000,
        compareAtPriceVnd: null,
        inStock: true,
      },
    ],
  },
  {
    id: "43823069-e360-470a-a852-26952c61c89d",
    slug: "ca-phe-rang-xay",
    name: "CÀ PHÊ RANG XAY",
    shortName: "Rang Xay",
    description: "Phin",
    category: "rang_xay",
    featured: false,
    media: [],
    variants: [
      {
        id: "412122ed-536d-4a87-92bd-1a70694bae67",
        sku: "DELIVN-RANG-XAY-250",
        label: "250g",
        weightGrams: 250,
        priceVnd: 168_000,
        compareAtPriceVnd: null,
        inStock: true,
      },
      {
        id: "8bf9c00c-30a7-483e-8bbf-5d586121bdcd",
        sku: "DELIVN-RANG-XAY-500",
        label: "500g",
        weightGrams: 500,
        priceVnd: 335_000,
        compareAtPriceVnd: null,
        inStock: true,
      },
    ],
  },
];

const legacyItems: CartItem[] = [
  {
    productId: catalog[0]!.id,
    productSlug: catalog[0]!.slug,
    productName: "Espresso",
    variantId: catalog[0]!.variants[0]!.id,
    variantLabel: "250g",
    image: null,
    unitPriceVndSnapshot: 162_000,
    quantity: 1,
  },
  {
    productId: catalog[0]!.id,
    productSlug: catalog[0]!.slug,
    productName: "Espresso",
    variantId: catalog[0]!.variants[1]!.id,
    variantLabel: "500g",
    image: null,
    unitPriceVndSnapshot: 297_000,
    quantity: 1,
  },
  {
    productId: catalog[1]!.id,
    productSlug: catalog[1]!.slug,
    productName: "Rang Xay",
    variantId: catalog[1]!.variants[0]!.id,
    variantLabel: "250g",
    image: null,
    unitPriceVndSnapshot: 135_000,
    quantity: 1,
  },
  {
    productId: catalog[1]!.id,
    productSlug: catalog[1]!.slug,
    productName: "Rang Xay",
    variantId: catalog[1]!.variants[1]!.id,
    variantLabel: "500g",
    image: null,
    unitPriceVndSnapshot: 270_000,
    quantity: 1,
  },
];

describe("cart price reconciliation", () => {
  it("reconciles legacy 4-SKU 864k cart to 1021k, tracks previous prices, and persists across reload", () => {
    expect(selectCartSubtotalVnd(legacyItems)).toBe(BigInt(864_000));

    const reconciled = reconcileCartWithProducts(legacyItems, catalog);
    expect(selectCartSubtotalVnd(reconciled)).toBe(BigInt(1_021_000));
    expect(hasUnconfirmedPriceChanges(reconciled)).toBe(true);
    expect(reconciled.map((i) => i.previousUnitPriceVnd)).toEqual([
      162_000,
      297_000,
      135_000,
      270_000,
    ]);

    // Reload persistence via localStorage serializer/parser
    const parsed = parseCartStorage(serializeCart(reconciled));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(hasUnconfirmedPriceChanges(parsed.payload.items)).toBe(true);
      const reReconciled = reconcileCartWithProducts(parsed.payload.items, catalog);
      expect(hasUnconfirmedPriceChanges(reReconciled)).toBe(true);
    }

    const confirmed = acknowledgeCartPriceChanges(reconciled);
    expect(hasUnconfirmedPriceChanges(confirmed)).toBe(false);
    expect(selectCartSubtotalVnd(confirmed)).toBe(BigInt(1_021_000));
  });

  it("marks missing variants unavailable without deleting cart items", () => {
    const missingItem: CartItem = {
      ...legacyItems[0]!,
      variantId: "99999999-9999-4999-8999-999999999999",
    };
    const reconciled = reconcileCartWithProducts([missingItem, legacyItems[1]!], catalog);
    expect(reconciled).toHaveLength(2);
    expect(hasUnavailableCartItems(reconciled)).toBe(true);
    expect(reconciled[0]?.unavailableReason).toBe("VARIANT_UNAVAILABLE");
    expect(reconciled[1]?.unavailableReason).toBeUndefined();
  });
});
