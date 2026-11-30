import { describe, expect, it, vi } from "vitest";

import { CheckoutValidationError, PriceChangedError } from "@/server/errors/commerce-error";
import { createCheckoutService } from "./checkout.service";

type FakeTx = { id: string };

const productId = "00000000-0000-4000-8000-000000000001";
const variantA = "00000000-0000-4000-8000-000000000101";
const variantB = "00000000-0000-4000-8000-000000000102";

function createDeps(priceA: number, priceB: number) {
  const insertOrder = vi.fn();
  const insertOrderItems = vi.fn();
  const reserveInventory = vi.fn();

  const service = createCheckoutService<FakeTx>({
    withTransaction: async (work) => work({ id: "tx-1" }),
    productRepository: {
      discoverVariantRelationships: async () => [
        { variantId: variantA, productId },
        { variantId: variantB, productId },
      ],
      lockProductsForShare: async () => [
        { id: productId, name: "Espresso", status: "active" },
      ],
      lockVariantsForShare: async () => [
        { id: variantA, productId, sku: "SKU-A", label: "250g", priceVnd: priceA, active: true },
        { id: variantB, productId, sku: "SKU-B", label: "500g", priceVnd: priceB, active: true },
      ],
    },
    inventoryRepository: {
      lockInventoryForUpdate: async () => [
        { variantId: variantA, quantity: 10, reservedQuantity: 0 },
        { variantId: variantB, quantity: 10, reservedQuantity: 0 },
      ],
      reserveInventory,
    },
    orderRepository: {
      getNextOrderNumberParts: async () => ({
        createdAt: new Date("2026-11-28T00:00:00Z"),
        sequenceValue: "1",
      }),
      insertOrder,
      insertOrderItems,
      insertInitialStatus: vi.fn(),
    },
    getShippingQuote: () => ({
      status: "QUOTED",
      quote: {
        providerId: "mock",
        providerName: "Standard",
        amountVnd: 30_000,
        destination: { address: "123 Đường ABC, TP. HCM" },
        weightGrams: 750,
        orderValueVnd: priceA + priceB,
        quotedAt: "2026-11-28T00:00:00Z",
      },
    }),
  });

  return { service, insertOrder, insertOrderItems, reserveInventory };
}

const baseCustomer = {
  name: "Nguyễn Văn A",
  phone: "0901234567",
  address: "123 Đường ABC, TP. HCM",
};

describe("checkout server-side price confirmation", () => {
  it("rejects with PriceChangedError and performs zero DB writes when a variant price changes", async () => {
    const { service, insertOrder, insertOrderItems, reserveInventory } = createDeps(173_000, 345_000);

    await expect(
      service.createOrder(
        {
          customer: baseCustomer,
          paymentMethod: "cod",
          expectedSubtotalVnd: 459_000,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 162_000 },
            { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 297_000 },
          ],
        },
        { userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(PriceChangedError);

    expect(insertOrder).not.toHaveBeenCalled();
    expect(insertOrderItems).not.toHaveBeenCalled();
    expect(reserveInventory).not.toHaveBeenCalled();
  });

  it("catches opposite variant price changes even when total subtotal remains unchanged", async () => {
    const { service, insertOrder, reserveInventory } = createDeps(210_000, 290_000);

    await expect(
      service.createOrder(
        {
          customer: baseCustomer,
          paymentMethod: "cod",
          expectedSubtotalVnd: 500_000,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 200_000 },
            { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 300_000 },
          ],
        },
        { userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(PriceChangedError);

    expect(insertOrder).not.toHaveBeenCalled();
    expect(reserveInventory).not.toHaveBeenCalled();
  });

  it("succeeds when expected variant prices and subtotal match authoritative DB prices", async () => {
    const { service, insertOrder, insertOrderItems, reserveInventory } = createDeps(173_000, 345_000);
    insertOrder.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000099",
      orderNumber: "DLV-20261130-000001",
      totalVnd: 548_000,
      paymentMethod: "cod",
      orderStatus: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date("2026-11-30T00:00:00Z"),
    });

    const result = await service.createOrder(
      {
        customer: baseCustomer,
        paymentMethod: "cod",
        expectedSubtotalVnd: 518_000,
        items: [
          { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 173_000 },
          { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 345_000 },
        ],
      },
      { userId: "user-1" },
    );

    expect(result.totalVnd).toBe(548_000);
    expect(insertOrder).toHaveBeenCalledTimes(1);
    expect(insertOrderItems).toHaveBeenCalledTimes(1);
    expect(reserveInventory).toHaveBeenCalledTimes(1);
  });

  it("rejects with CheckoutValidationError when required expected pricing fields are missing or invalid", async () => {
    const { service, insertOrder, reserveInventory } = createDeps(173_000, 345_000);

    await expect(
      service.createOrder(
        {
          customer: baseCustomer,
          paymentMethod: "cod",
          expectedSubtotalVnd: undefined as unknown as number,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 173_000 },
          ],
        },
        { userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(CheckoutValidationError);

    await expect(
      service.createOrder(
        {
          customer: baseCustomer,
          paymentMethod: "cod",
          expectedSubtotalVnd: 173_000,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: -1 },
          ],
        },
        { userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(CheckoutValidationError);

    expect(insertOrder).not.toHaveBeenCalled();
    expect(reserveInventory).not.toHaveBeenCalled();
  });

  it("never lets client-supplied prices override authoritative DB prices", async () => {
    const { service, insertOrder, reserveInventory } = createDeps(173_000, 345_000);

    await expect(
      service.createOrder(
        {
          customer: baseCustomer,
          paymentMethod: "cod",
          expectedSubtotalVnd: 2,
          items: [
            { variantId: variantA, quantity: 1, expectedUnitPriceVnd: 1 },
            { variantId: variantB, quantity: 1, expectedUnitPriceVnd: 1 },
          ],
        },
        { userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(PriceChangedError);

    expect(insertOrder).not.toHaveBeenCalled();
    expect(reserveInventory).not.toHaveBeenCalled();
  });
});
