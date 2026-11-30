import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PriceChangedError } from "@/server/errors/commerce-error";
import { closeDb, getDb } from "@/server/db";
import {
  inventory,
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

describeDatabase("PostgreSQL simplified shipping order creation integration", () => {
  const db = getDb();
  const suffix = randomUUID();
  const userId = randomUUID();
  const productId = randomUUID();
  const [v250, v500, vRx250, vRx500, vExact200k] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ].sort();
  const historicalOrderId = randomUUID();

  const service = createCheckoutService(undefined, {
    shippingProvider: new SimplifiedShippingQuoteProvider(),
  });

  const baseCustomer = {
    name: "Nguyễn Văn Test",
    phone: "0901234567",
    address: "123 Đường Cà Phê, Phường Bến Nghé, Thành phố Hồ Chí Minh, Việt Nam",
  };

  beforeAll(async () => {
    await db.insert(user).values({
      id: userId,
      name: "Shipping Integration User",
      email: `ship-int-${suffix}@example.local`,
      emailVerified: true,
    });

    await db.insert(products).values({
      id: productId,
      slug: `ship-int-coffee-${suffix}`,
      name: "Shipping Integration Coffee",
      shortName: "Ship Coffee",
      category: "espresso",
      description: "Integration test product",
      status: "active",
    });

    await db.insert(productVariants).values([
      {
        id: v250,
        productId,
        sku: `SI-E250-${suffix}`,
        label: "Espresso 250g",
        weightGrams: 250,
        priceVnd: 173_000,
        active: true,
      },
      {
        id: v500,
        productId,
        sku: `SI-E500-${suffix}`,
        label: "Espresso 500g",
        weightGrams: 500,
        priceVnd: 345_000,
        active: true,
      },
      {
        id: vRx250,
        productId,
        sku: `SI-R250-${suffix}`,
        label: "Rang Xay 250g",
        weightGrams: 250,
        priceVnd: 168_000,
        active: true,
      },
      {
        id: vRx500,
        productId,
        sku: `SI-R500-${suffix}`,
        label: "Rang Xay 500g",
        weightGrams: 500,
        priceVnd: 335_000,
        active: true,
      },
      {
        id: vExact200k,
        productId,
        sku: `SI-EXACT-${suffix}`,
        label: "Exact 200k",
        weightGrams: 250,
        priceVnd: 200_000,
        active: true,
      },
    ]);

    await db.insert(inventory).values([
      { variantId: v250, quantity: 20, reservedQuantity: 0 },
      { variantId: v500, quantity: 20, reservedQuantity: 0 },
      { variantId: vRx250, quantity: 20, reservedQuantity: 0 },
      { variantId: vRx500, quantity: 20, reservedQuantity: 0 },
      { variantId: vExact200k, quantity: 20, reservedQuantity: 0 },
    ]);

    // Historical order at legacy price 162,000 + old shipping 0
    await db.insert(orders).values({
      id: historicalOrderId,
      orderNumber: `DLV-SHIST-${suffix.slice(0, 8)}`,
      userId,
      customerName: "Historical Shipping Customer",
      phone: "0901234567",
      address: "123 Historical St",
      paymentMethod: "cod",
      subtotalVnd: 162_000,
      shippingFeeVnd: 0,
      totalVnd: 162_000,
      orderStatus: "pending",
      paymentStatus: "unpaid",
    });

    await db.insert(orderItems).values({
      orderId: historicalOrderId,
      productId,
      variantId: v250,
      productNameSnapshot: "Shipping Integration Coffee",
      variantNameSnapshot: "Espresso 250g",
      skuSnapshot: `SI-E250-${suffix}`,
      unitPriceVndSnapshot: 162_000,
      quantity: 1,
      lineTotalVnd: 162_000,
    });
  });

  afterAll(async () => {
    const userOrders = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.userId, userId));
    const userOrderIds = userOrders.map((r) => r.id);
    if (userOrderIds.length > 0) {
      await db.delete(orderStatusHistory).where(inArray(orderStatusHistory.orderId, userOrderIds));
      await db.delete(orderItems).where(inArray(orderItems.orderId, userOrderIds));
      await db.delete(orders).where(inArray(orders.id, userOrderIds));
    }
    await db
      .delete(inventory)
      .where(inArray(inventory.variantId, [v250, v500, vRx250, vRx500, vExact200k]));
    await db.delete(productVariants).where(eq(productVariants.productId, productId));
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(user).where(eq(user.id, userId));
    await closeDb();
  });

  it("Scenario A: creates free shipping order (0 VND) when subtotal < 1.000.000 VND", async () => {
    const normalized = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "cod",
      expectedSubtotalVnd: 173_000,
      items: [{ variantId: v250, quantity: 1, expectedUnitPriceVnd: 173_000 }],
    });
    const order = await service.createOrder(normalized, { userId });
    expect(order.totalVnd).toBe(173_000);
    expect(order.paymentStatus).toBe("unpaid");

    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.subtotalVnd).toBe(173_000);
    expect(row.shippingFeeVnd).toBe(0);
    expect(row.totalVnd).toBe(173_000);
  });

  it("Scenario B: charges 25.000 VND shipping when subtotal is exactly 1.000.000 VND", async () => {
    const normalized = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "cod",
      expectedSubtotalVnd: 1_000_000,
      items: [{ variantId: vExact200k, quantity: 5, expectedUnitPriceVnd: 200_000 }],
    });
    const order = await service.createOrder(normalized, { userId });
    expect(order.totalVnd).toBe(1_025_000);

    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.subtotalVnd).toBe(1_000_000);
    expect(row.shippingFeeVnd).toBe(25_000);
    expect(row.totalVnd).toBe(1_025_000);
  });

  it("Scenario C & D & E: blocks legacy 864k price/shipping tampering and creates 1.046.000 VND order after reconfirmation", async () => {
    const ordersBefore = await db.select().from(orders).where(eq(orders.userId, userId));

    // Legacy 864k attempt (old prices & old 0 shipping threshold)
    const staleInput = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "cod",
      expectedSubtotalVnd: 864_000,
      items: [
        { variantId: v250, quantity: 1, expectedUnitPriceVnd: 162_000 },
        { variantId: v500, quantity: 1, expectedUnitPriceVnd: 297_000 },
        { variantId: vRx250, quantity: 1, expectedUnitPriceVnd: 135_000 },
        { variantId: vRx500, quantity: 1, expectedUnitPriceVnd: 270_000 },
      ],
    });
    await expect(service.createOrder(staleInput, { userId })).rejects.toBeInstanceOf(PriceChangedError);

    const ordersAfterReject = await db.select().from(orders).where(eq(orders.userId, userId));
    expect(ordersAfterReject).toHaveLength(ordersBefore.length);

    // Reconfirmed 1.021.000 VND -> server computes +25.000 VND = 1.046.000 VND
    const confirmedInput = normalizeCheckoutInput({
      customer: baseCustomer,
      paymentMethod: "cod",
      expectedSubtotalVnd: 1_021_000,
      items: [
        { variantId: v250, quantity: 1, expectedUnitPriceVnd: 173_000 },
        { variantId: v500, quantity: 1, expectedUnitPriceVnd: 345_000 },
        { variantId: vRx250, quantity: 1, expectedUnitPriceVnd: 168_000 },
        { variantId: vRx500, quantity: 1, expectedUnitPriceVnd: 335_000 },
      ],
    });
    const order = await service.createOrder(confirmedInput, { userId });
    expect(order.totalVnd).toBe(1_046_000);

    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.subtotalVnd).toBe(1_021_000);
    expect(row.shippingFeeVnd).toBe(25_000);
    expect(row.totalVnd).toBe(1_046_000);
  });

  it("Scenario F: preserves historical order pricing and shipping snapshot unchanged", async () => {
    const [hist] = await db.select().from(orders).where(eq(orders.id, historicalOrderId));
    expect(hist.subtotalVnd).toBe(162_000);
    expect(hist.shippingFeeVnd).toBe(0);
    expect(hist.totalVnd).toBe(162_000);
  });
});
