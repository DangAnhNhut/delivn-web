import { z } from "zod";

import type { CheckoutInput } from "./checkout";
import { MAX_QUANTITY_PER_VARIANT } from "./commerce-limits";

export const MAX_CHECKOUT_ITEMS = 50;
const MAX_CHECKOUT_PRICE_VND = 2_147_483_647;

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().max(254).email().transform((value) => value.toLowerCase()).optional(),
);

const optionalNoteSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().max(1_000).optional(),
);

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9\s().-]+$/)
  .transform((value) => value.replace(/[\s().-]/g, ""))
  .refine((value) => /^\+?\d{8,16}$/.test(value), "Phone must contain 8 to 16 digits.");

export const checkoutSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(2).max(100),
    phone: phoneSchema,
    email: optionalEmailSchema,
    address: z.string().trim().min(5).max(500),
    note: optionalNoteSchema,
  }),
  paymentMethod: z.enum(["cod", "bank_transfer"]),
  expectedSubtotalVnd: z.number().int().min(0).max(MAX_CHECKOUT_PRICE_VND),
  items: z
    .array(
      z.object({
        variantId: z.uuid(),
        quantity: z.number().int().positive().max(MAX_QUANTITY_PER_VARIANT),
        expectedUnitPriceVnd: z.number().int().min(0).max(MAX_CHECKOUT_PRICE_VND),
      }),
    )
    .min(1)
    .max(MAX_CHECKOUT_ITEMS),
});

checkoutSchema satisfies z.ZodType<CheckoutInput>;
