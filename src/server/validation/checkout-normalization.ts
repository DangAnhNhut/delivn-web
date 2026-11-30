import { MAX_QUANTITY_PER_VARIANT, type CheckoutInput } from "@/contracts";
import { CheckoutValidationError } from "@/server/errors/commerce-error";

export type NormalizedCheckoutInput = Omit<CheckoutInput, "items"> & {
  items: ReadonlyArray<{
    variantId: string;
    quantity: number;
    expectedUnitPriceVnd: number;
  }>;
};

export function normalizeCheckoutInput(input: CheckoutInput): NormalizedCheckoutInput {
  const aggregated = new Map<
    string,
    { quantity: number; expectedUnitPriceVnd: number }
  >();
  for (const item of input.items) {
    const existing = aggregated.get(item.variantId);
    const quantity = (existing?.quantity ?? 0) + item.quantity;
    if (quantity > MAX_QUANTITY_PER_VARIANT) {
      throw new CheckoutValidationError(
        `Quantity for variant ${item.variantId} exceeds ${MAX_QUANTITY_PER_VARIANT}.`,
        { path: ["items"], variantId: item.variantId },
      );
    }
    if (
      existing !== undefined &&
      existing.expectedUnitPriceVnd !== item.expectedUnitPriceVnd
    ) {
      throw new CheckoutValidationError(
        `Conflicting expected unit price for variant ${item.variantId}.`,
        { path: ["items"], variantId: item.variantId },
      );
    }
    aggregated.set(item.variantId, {
      quantity,
      expectedUnitPriceVnd: item.expectedUnitPriceVnd,
    });
  }

  const items = [...aggregated.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([variantId, data]) => ({
      variantId,
      quantity: data.quantity,
      expectedUnitPriceVnd: data.expectedUnitPriceVnd,
    }));

  return {
    customer: input.customer,
    paymentMethod: input.paymentMethod,
    expectedSubtotalVnd: input.expectedSubtotalVnd,
    items,
  };
}
