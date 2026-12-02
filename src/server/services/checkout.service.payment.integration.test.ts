import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { CheckoutValidationError } from "@/server/errors/commerce-error";
import { closeDb, getDb } from "@/server/db";
import {
  inventory,
  orderFulfillments,
  orderItems,
  orderStatusHistory,
  orders,
  productVariants,
  products,
  user,
} from "@/server/db/schema";
import { normalizeCheckoutInput } from "@/server/validation/checkout-normalization";
import { createCheckoutService } from "./checkout.service";
import { SimplifiedShippingQuoteProvider } from "./shipping.service";

function approvedLocalDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return localHost && url.pathname === "/delivn_dev" ? raw : undefined;
  } catch {
    return undefined;
  }
}

loadEnvConfig(process.cwd());
const databaseUrl = approvedLocalDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

const BANK_ENV_KEYS = [
  "DELIVN_BANK_TRANSFER_ENABLED",
  "DELIVN_BANK_BIN",
  "DELIVN_BANK_NAME",
  "DELIVN_BANK_ACCOUNT_NUMBER",
  "DELIVN_BANK_ACCOUNT_HOLDER",
] as const;

describeDatabase("PostgreSQL COD & Bank Transfer checkout integration", () => {
  const db = getDb();
  const suffix = randomUUID();
  const userId = randomUUID();
  const productId = randomUUID();
  const [v250, v500, vRx250, vRx500] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ].sort();

  const service = createCheckoutService(undefined, {
    shippingProvider: new SimplifiedShippingQuoteProvider(),
  });

  const baseCustomer = {
    name: "Payment Integration User",
    phone: "0901234567",
    address: "123 Đường Cà Phê, Phường Bến Nghé, Thành phố Hồ Chí Minh, Việt Nam",
  };

  const envSnapshot = Object.fromEntries(BANK_ENV_KEYS.map((k) => [k, process.env[k]]));

  afterEach(() => {
    for (const k of BANK_ENV_KEYS) {
      if (envSnapshot[k] === undefined) delete process.env[k];
      else process.env[k] = envSnapshot[k];
    }
  });

  beforeAll(async () => {
    await db.insert(user).values({
      id: userId,
      name: "Payment Integration User",
      email: `pay-int-${suffix}@example.local`,
      emailVerified: true,
    });

    await db.insert(products).values({
      id: productId,
      slug: `pay-int-coffee-${suffix}`,
      name: "Payment Integration Coffee",
      shortName: "Pay Coffee",
      category: "espresso",
      description: "Integration test product",
      status: "active",
    });

    await db.insert(productVariants).values([
      { id: v250, productId, sku: `PI-E250-${suffix}`, label: "E250", weightGrams: 250, priceVnd: 173_000, active: true },
      { id: v500, productId, sku: `PI-E500-${suffix}`, label: "E500", weightGrams: 500, priceVnd: 345_000, active: true },
      { id: vRx250, productId, sku: `PI-R250-${suffix}`, label: "R250", weightGrams: 250, priceVnd: 168_000, active: true },
      { id: vRx500, productId, sku: `PI-R500-${suffix}`, label: "R500", weightGrams: 500, priceVnd: 335_000, active: true },
    ]);

    await db.insert(inventory).values([
      { variantId: v250, quantity: 20, reservedQuantity: 0 },
      { variantId: v500, quantity: 20, reservedQuantity: 0 },
      { variantId: vRx250, quantity: 20, reservedQuantity: 0 },
      { variantId: vRx500, quantity: 20, reservedQuantity: 0 },
    ]);
  });

  afterAll(async () => {
    const userOrders = await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, userId));
    const userOrderIds = userOrders.map((r) => r.id);
    if (userOrderIds.length > 0) {
      await db.delete(orderFulfillments).where(inArray(orderFulfillments.orderId, userOrderIds));
      await db.delete(orderStatusHistory).where(inArray(orderStatusHistory.orderId, userOrderIds));
      await db.delete(orderItems).where(inArray(orderItems.orderId, userOrderIds));
      await db.delete(orders).where(inArray(orders.id, userOrderIds));
    }
    await db.delete(inventory).where(inArray(inventory.variantId, [v250, v500, vRx250, vRx500]));
    await db.delete(productVariants).where(eq(productVariants.productId, productId));
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(user).where(eq(user.id, userId));
    await closeDb();
  });

  it("rejects bank_transfer when company bank configuration is disabled", async () => {
    for (const k of BANK_ENV_KEYS) delete process.env[k];
    const input = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "bank_transfer",
      expectedSubtotalVnd: 173_000,
      items: [{ variantId: v250, quantity: 1, expectedUnitPriceVnd: 173_000 }],
    });

    await expect(service.createOrder(input, { userId })).rejects.toBeInstanceOf(
      CheckoutValidationError,
    );
  });

  it("creates COD order with unpaid status and bank_transfer order with pending status + VietQR when synthetic config is enabled", async () => {
    const codInput = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "cod",
      expectedSubtotalVnd: 173_000,
      items: [{ variantId: v250, quantity: 1, expectedUnitPriceVnd: 173_000 }],
    });
    const codOrder = await service.createOrder(codInput, { userId });
    expect(codOrder.paymentMethod).toBe("cod");
    expect(codOrder.paymentStatus).toBe("unpaid");
    expect(codOrder.orderStatus).toBe("pending");
    expect(codOrder.totalVnd).toBe(173_000);
    expect(codOrder.bankTransfer).toBeUndefined();

    process.env.DELIVN_BANK_TRANSFER_ENABLED = "true";
    process.env.DELIVN_BANK_BIN = "970436";
    process.env.DELIVN_BANK_NAME = "Synthetic Bank";
    process.env.DELIVN_BANK_ACCOUNT_NUMBER = "0011001234567";
    process.env.DELIVN_BANK_ACCOUNT_HOLDER = "CONG TY DELIVN";

    const bankInput = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "bank_transfer",
      expectedSubtotalVnd: 1_021_000,
      items: [
        { variantId: v250, quantity: 1, expectedUnitPriceVnd: 173_000 },
        { variantId: v500, quantity: 1, expectedUnitPriceVnd: 345_000 },
        { variantId: vRx250, quantity: 1, expectedUnitPriceVnd: 168_000 },
        { variantId: vRx500, quantity: 1, expectedUnitPriceVnd: 335_000 },
      ],
    });
    const bankOrder = await service.createOrder(bankInput, { userId });
    expect(bankOrder.paymentMethod).toBe("bank_transfer");
    expect(bankOrder.paymentStatus).toBe("pending");
    expect(bankOrder.orderStatus).toBe("pending");
    expect(bankOrder.totalVnd).toBe(1_046_000);
    expect(bankOrder.bankTransfer).toMatchObject({
      bankName: "Synthetic Bank",
      accountNumber: "0011001234567",
      accountHolder: "CONG TY DELIVN",
      amountVnd: 1_046_000,
      transferReference: `DELIVN ${bankOrder.orderNumber}`,
    });
    expect(bankOrder.bankTransfer?.vietQrPayload).toContain("1046000");
    expect(bankOrder.bankTransfer?.vietQrPayload).toContain(`DELIVN ${bankOrder.orderNumber}`);
  });
});

