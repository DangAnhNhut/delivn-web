import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PriceChangedError } from "@/server/errors/commerce-error";
import { closeDb, getDb, withTransaction } from "@/server/db";
import {
  inventory,
  orderItems,
  orderStatusHistory,
  orders,
  productVariants,
  products,
  user,
} from "@/server/db/schema";
import { createInventoryRepository } from "@/server/repositories/inventory.repository";
import { createOrderRepository } from "@/server/repositories/order.repository";
import { createProductRepository } from "@/server/repositories/product.repository";
import { createCheckoutService } from "./checkout.service";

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

describeDatabase("PostgreSQL transactional checkout price confirmation integration", () => {
  const db = getDb();
  const suffix = randomUUID();
  const userId = randomUUID();
  const productId = randomUUID();
  const [variantA, variantB] = [randomUUID(), randomUUID()].sort();
  const historicalOrderId = randomUUID();

  const service = createCheckoutService({
    withTransaction,
    productRepository: createProductRepository(),
    inventoryRepository: createInventoryRepository(),
    orderRepository: createOrderRepository(),
    // Isolated test-only shipping quote provider; production shipping remains blocked.
    getShippingQuote: ({ subtotalVnd, address, weightGrams }) => ({
      status: "QUOTED",
      quote: {
        providerId: "test-isolated",
        providerName: "Test Isolated",
        amountVnd: 30_000,
        destination: { address },
        weightGrams: weightGrams ?? 500,
        orderValueVnd: subtotalVnd,
        quotedAt: new Date().toISOString(),
      },
    }),
  });

  beforeAll(async () => {
    await db.insert(user).values({
      id: userId,
      name: "Price Guard Test User",
      email: `price-guard-${suffix}@example.local`,
      emailVerified: true,
    });

    await db.insert(products).values({
      id: productId,
      slug: `price-guard-espresso-${suffix}`,
      name: "Price Guard Espresso",
      shortName: "PG Espresso",
      category: "espresso",
      description: "Integration test product",
      status: "active",
    });

    await db.insert(productVariants).values([
      {
        id: variantA,
        productId,
        sku: `PG-250-${suffix}`,
        label: "250g",
        weightGrams: 250,
        priceVnd: 173_000,
        active: true,
      },
      {
        id: variantB,
        productId,
        sku: `PG-500-${suffix}`,
        label: "500g",
        weightGrams: 500,
        priceVnd: 345_000,
        active: true,
      },
    ]);

    await db.insert(inventory).values([
      { variantId: variantA, quantity: 10, reservedQuantity: 0 },
      { variantId: variantB, quantity: 10, reservedQuantity: 0 },
    ]);

    // Seed historical order at legacy price (162_000)
    await db.insert(orders).values({
      id: historicalOrderId,
      orderNumber: `DLV-HIST-${suffix.slice(0, 8)}`,
      userId,
      customerName: "Historical Customer",
      phone: "0901234567",
      address: "123 Historical St",
      paymentMethod: "cod",
      subtotalVnd: 162_000,
      shippingFeeVnd: 30_000,
      totalVnd: 192_000,
      orderStatus: "pending",
      paymentStatus: "unpaid",
    });

    await db.insert(orderItems).values({
      orderId: historicalOrderId,
      productId,
      variantId: variantA,
      productNameSnapshot: "Price Guard Espresso",
      variantNameSnapshot: "250g",
      skuSnapshot: `PG-250-${suffix}`,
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
    const userOrderIds = userOrders.map((row) => row.id);
    if (userOrderIds.length > 0) {
      await db.delete(orderStatusHistory).where(inArray(orderStatusHistory.orderId, userOrderIds));
      await db.delete(orderItems).where(inArray(orderItems.orderId, userOrderIds));
      await db.delete(orders).where(inArray(orders.id, userOrderIds));
    }
    await db.delete(inventory).where(eq(inventory.variantId, variantA));
    await db.delete(inventory).where(eq(inventory.variantId, variantB));
    await db.delete(productVariants).where(eq(productVariants.productId, productId));
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(user).where(eq(user.id, userId));
    await closeDb();
  });

  it("rejects concurrent price mismatch inside DB transaction with zero order or inventory side effects", async () => {
    await expect(
      service.createOrder(
        {
          customer: {
            name: "Nguyễn Văn A",
            phone: "0901234567",
            address: "123 Đường ABC, TP. HCM",
          },
          paymentMethod: "cod",
          expectedSubtotalVnd: 459_000,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 162_000 },
            { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 297_000 },
          ],
        },
        { userId },
      ),
    ).rejects.toBeInstanceOf(PriceChangedError);

    const userOrders = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId));
    expect(userOrders).toHaveLength(1);
    expect(userOrders[0].id).toBe(historicalOrderId);

    const invRows = await db
      .select()
      .from(inventory)
      .where(eq(inventory.variantId, variantA));
    expect(invRows[0].reservedQuantity).toBe(0);
  });

  it("creates order and reserves inventory when expected prices match DB, while historical order remains unchanged", async () => {
    const created = await service.createOrder(
      {
        customer: {
          name: "Nguyễn Văn A",
          phone: "0901234567",
          address: "123 Đường ABC, TP. HCM",
        },
        paymentMethod: "cod",
        expectedSubtotalVnd: 518_000,
        items: [
          { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 173_000 },
          { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 345_000 },
        ],
      },
      { userId },
    );

    expect(created.totalVnd).toBe(548_000);

    const invA = await db.select().from(inventory).where(eq(inventory.variantId, variantA));
    const invB = await db.select().from(inventory).where(eq(inventory.variantId, variantB));
    expect(invA[0].reservedQuantity).toBe(1);
    expect(invB[0].reservedQuantity).toBe(1);

    const histOrder = await db
      .select()
      .from(orders)
      .where(eq(orders.id, historicalOrderId));
    expect(histOrder[0].subtotalVnd).toBe(162_000);
    expect(histOrder[0].totalVnd).toBe(192_000);

    const histItems = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, historicalOrderId));
    expect(histItems[0].unitPriceVndSnapshot).toBe(162_000);
  });
});
