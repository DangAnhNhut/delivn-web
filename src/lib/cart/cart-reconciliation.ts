import type { ProductDTO, ProductVariantDTO } from "@/contracts";
import { getProductDisplayName } from "@/lib/storefront/product-presentation";

import type { CartItem } from "./cart-types";

export function reconcileCartWithProducts(
  items: readonly CartItem[],
  products: readonly ProductDTO[],
): CartItem[] {
  const activeVariants = new Map<
    string,
    { product: ProductDTO; variant: ProductVariantDTO }
  >();

  for (const product of products) {
    for (const variant of product.variants) {
      activeVariants.set(variant.id, { product, variant });
    }
  }

  let changed = false;

  const nextItems = items.map((item) => {
    const match = activeVariants.get(item.variantId);
    if (!match) {
      if (item.unavailableReason === "VARIANT_UNAVAILABLE") {
        return item;
      }
      changed = true;
      return {
        ...item,
        unavailableReason: "VARIANT_UNAVAILABLE" as const,
      };
    }

    const { product, variant } = match;
    const nextName = getProductDisplayName(product);
    const priceChanged = variant.priceVnd !== item.unitPriceVndSnapshot;
    const previousUnitPriceVnd = priceChanged
      ? (item.previousUnitPriceVnd ?? item.unitPriceVndSnapshot)
      : item.previousUnitPriceVnd;
    const normalizedPrevious =
      previousUnitPriceVnd === variant.priceVnd ? undefined : previousUnitPriceVnd;

    if (
      !priceChanged &&
      item.productName === nextName &&
      item.variantLabel === variant.label &&
      item.previousUnitPriceVnd === normalizedPrevious &&
      item.unavailableReason === undefined
    ) {
      return item;
    }

    changed = true;
    const updated: CartItem = {
      ...item,
      productId: product.id,
      productSlug: product.slug,
      productName: nextName,
      variantLabel: variant.label,
      unitPriceVndSnapshot: variant.priceVnd,
    };

    if (normalizedPrevious !== undefined) {
      updated.previousUnitPriceVnd = normalizedPrevious;
    } else {
      delete updated.previousUnitPriceVnd;
    }
    delete updated.unavailableReason;

    return updated;
  });

  return changed ? nextItems : [...items];
}

export function acknowledgeCartPriceChanges(
  items: readonly CartItem[],
): CartItem[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.previousUnitPriceVnd === undefined) return item;
    changed = true;
    const copy = { ...item };
    delete copy.previousUnitPriceVnd;
    return copy;
  });
  return changed ? next : [...items];
}

export function hasUnconfirmedPriceChanges(items: readonly CartItem[]): boolean {
  return items.some((item) => item.previousUnitPriceVnd !== undefined);
}

export function hasUnavailableCartItems(items: readonly CartItem[]): boolean {
  return items.some((item) => item.unavailableReason !== undefined);
}

