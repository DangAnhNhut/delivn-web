import type { OrderDTO } from "@/contracts";
import { withTransaction, type DbTransaction } from "@/server/db";
import {
  buildTransferReference,
  buildVietQrPayload,
} from "@/lib/payment/vietqr";
import { getBankTransferConfig } from "@/server/config/bank-transfer";
import {
  CheckoutValidationError,
  InsufficientInventoryError,
  ItemUnavailableError,
  PriceChangedError,
  ShippingQuoteRequiredError,
} from "@/server/errors/commerce-error";
import {
  createInventoryRepository,
  type InventoryReservation,
  type LockedInventory,
} from "@/server/repositories/inventory.repository";
import {
  createOrderRepository,
  type NewOrder,
  type NewOrderItem,
  type OrderRecord,
} from "@/server/repositories/order.repository";
import {
  createProductRepository,
  type LockedProduct,
  type LockedVariant,
  type VariantRelationship,
} from "@/server/repositories/product.repository";
import { assertSortedUniqueIds } from "@/server/repositories/types";
import { checkedAddVnd, checkedMultiplyVnd } from "@/server/utils/money";
import { formatOrderNumber } from "@/server/utils/order-number";
import type { NormalizedCheckoutInput } from "@/server/validation/checkout-normalization";

import { mapOrderToDto } from "./order.service";
import {
  createDefaultShippingQuoteService,
  type ShippingQuoteProvider,
  type ShippingQuoteRequest,
  type ShippingQuoteResult,
} from "./shipping.service";

type ProductCheckoutRepository<TTransaction> = {
  discoverVariantRelationships(
    transaction: TTransaction,
    variantIds: readonly string[],
  ): Promise<VariantRelationship[]>;
  lockProductsForShare(
    transaction: TTransaction,
    productIds: readonly string[],
  ): Promise<LockedProduct[]>;
  lockVariantsForShare(
    transaction: TTransaction,
    variantIds: readonly string[],
  ): Promise<LockedVariant[]>;
};

type InventoryCheckoutRepository<TTransaction> = {
  lockInventoryForUpdate(
    transaction: TTransaction,
    variantIds: readonly string[],
  ): Promise<LockedInventory[]>;
  reserveInventory(
    transaction: TTransaction,
    reservations: readonly InventoryReservation[],
  ): Promise<void>;
};

type OrderCheckoutRepository<TTransaction> = {
  getNextOrderNumberParts(
    transaction: TTransaction,
  ): Promise<{ createdAt: Date; sequenceValue: string }>;
  insertOrder(transaction: TTransaction, order: NewOrder): Promise<OrderRecord>;
  insertOrderItems(transaction: TTransaction, items: readonly NewOrderItem[]): Promise<void>;
  insertInitialStatus(transaction: TTransaction, orderId: string): Promise<void>;
  insertOrderFulfillmentSnapshot?(
    transaction: TTransaction,
    data: {
      orderId: string;
      bankName?: string;
      bankAccountNumber?: string;
      bankAccountHolder?: string;
      transferReference?: string;
      vietqrPayload?: string;
    },
  ): Promise<void>;
};

export type CheckoutDependencies<TTransaction> = {
  withTransaction<T>(work: (transaction: TTransaction) => Promise<T>): Promise<T>;
  productRepository: ProductCheckoutRepository<TTransaction>;
  inventoryRepository: InventoryCheckoutRepository<TTransaction>;
  orderRepository: OrderCheckoutRepository<TTransaction>;
  getShippingQuote(
    request: ShippingQuoteRequest,
  ): Promise<ShippingQuoteResult> | ShippingQuoteResult;
};

export type CheckoutServiceOptions = {
  shippingProvider?: ShippingQuoteProvider;
};

export type CheckoutOwnership = { userId: string };

function productionDependencies(
  shippingProvider?: ShippingQuoteProvider,
): CheckoutDependencies<DbTransaction> {
  const shippingService = createDefaultShippingQuoteService(shippingProvider);
  return {
    withTransaction,
    productRepository: createProductRepository(),
    inventoryRepository: createInventoryRepository(),
    orderRepository: createOrderRepository(),
    getShippingQuote: (request) => shippingService.getQuote(request),
  };
}

function requireCompleteSet<T extends { id?: string; variantId?: string }>(
  rows: readonly T[],
  expectedIds: readonly string[],
): void {
  const actualIds = rows.map((row) => row.id ?? row.variantId).sort();
  if (actualIds.length !== expectedIds.length || actualIds.some((id, index) => id !== expectedIds[index])) {
    throw new ItemUnavailableError();
  }
}

export function createCheckoutService<TTransaction = DbTransaction>(
  dependencies?: CheckoutDependencies<TTransaction>,
  options?: CheckoutServiceOptions,
) {
  const deps =
    dependencies ??
    (productionDependencies(options?.shippingProvider) as unknown as CheckoutDependencies<TTransaction>);

  return {
    async createOrder(
      input: NormalizedCheckoutInput,
      ownership: CheckoutOwnership,
    ): Promise<OrderDTO> {
      const bankConfig = getBankTransferConfig();
      if (input.paymentMethod === "bank_transfer" && !bankConfig.enabled) {
        throw new CheckoutValidationError(
          "Phương thức thanh toán chuyển khoản ngân hàng đang được cập nhật, vui lòng chọn phương thức khác.",
        );
      }
      if (
        typeof input.expectedSubtotalVnd !== "number" ||
        !Number.isInteger(input.expectedSubtotalVnd) ||
        input.expectedSubtotalVnd < 0
      ) {
        throw new CheckoutValidationError("Missing or invalid expected subtotal.");
      }
      for (const item of input.items) {
        if (
          typeof item.expectedUnitPriceVnd !== "number" ||
          !Number.isInteger(item.expectedUnitPriceVnd) ||
          item.expectedUnitPriceVnd < 0
        ) {
          throw new CheckoutValidationError("Missing or invalid expected unit price.", {
            variantId: item.variantId,
          });
        }
      }
      const variantIds = input.items.map((item) => item.variantId);
      assertSortedUniqueIds(variantIds);

      return deps.withTransaction(async (transaction) => {
        const relationships = await deps.productRepository.discoverVariantRelationships(
          transaction,
          variantIds,
        );
        requireCompleteSet(
          relationships.map((row) => ({ id: row.variantId })),
          variantIds,
        );

        const discoveredProductByVariant = new Map(
          relationships.map((row) => [row.variantId, row.productId]),
        );
        const productIds = [...new Set(relationships.map((row) => row.productId))].sort();
        assertSortedUniqueIds(productIds);

        const lockedProducts = await deps.productRepository.lockProductsForShare(
          transaction,
          productIds,
        );
        requireCompleteSet(lockedProducts, productIds);

        const lockedVariants = await deps.productRepository.lockVariantsForShare(
          transaction,
          variantIds,
        );
        requireCompleteSet(lockedVariants, variantIds);

        const productById = new Map(lockedProducts.map((product) => [product.id, product]));
        const variantById = new Map(lockedVariants.map((variant) => [variant.id, variant]));

        for (const variantId of variantIds) {
          const variant = variantById.get(variantId);
          const discoveredProductId = discoveredProductByVariant.get(variantId);
          if (
            !variant ||
            !discoveredProductId ||
            variant.productId !== discoveredProductId ||
            !productById.has(variant.productId)
          ) {
            throw new ItemUnavailableError();
          }
        }

        if (
          lockedProducts.some((product) => product.status !== "active") ||
          lockedVariants.some((variant) => !variant.active)
        ) {
          throw new ItemUnavailableError();
        }

        const lockedInventory = await deps.inventoryRepository.lockInventoryForUpdate(
          transaction,
          variantIds,
        );
        requireCompleteSet(lockedInventory, variantIds);
        const inventoryByVariant = new Map(
          lockedInventory.map((row) => [row.variantId, row]),
        );

        let subtotalVnd = 0;
        const pendingItems = input.items.map((item) => {
          const variant = variantById.get(item.variantId);
          const stock = inventoryByVariant.get(item.variantId);
          if (!variant || !stock) {
            throw new ItemUnavailableError();
          }
          if (stock.quantity - stock.reservedQuantity < item.quantity) {
            throw new InsufficientInventoryError();
          }
          const product = productById.get(variant.productId);
          if (!product) {
            throw new ItemUnavailableError();
          }
          if (item.expectedUnitPriceVnd !== variant.priceVnd) {
            throw new PriceChangedError();
          }
          const lineTotalVnd = checkedMultiplyVnd(variant.priceVnd, item.quantity);
          subtotalVnd = checkedAddVnd(subtotalVnd, lineTotalVnd);
          return {
            productId: product.id,
            variantId: variant.id,
            productNameSnapshot: product.name,
            variantNameSnapshot: variant.label,
            skuSnapshot: variant.sku,
            unitPriceVndSnapshot: variant.priceVnd,
            quantity: item.quantity,
            lineTotalVnd,
          };
        });

        if (input.expectedSubtotalVnd !== subtotalVnd) {
          throw new PriceChangedError();
        }

        const totalWeightGrams = pendingItems.reduce((acc, item) => {
          const variant = variantById.get(item.variantId);
          return acc + (variant?.weightGrams ?? 500) * item.quantity;
        }, 0);

        const quoteResult = await deps.getShippingQuote({
          subtotalVnd,
          address: input.customer.address,
          weightGrams: totalWeightGrams,
        });

        if (
          quoteResult.status !== "QUOTED" ||
          !Number.isInteger(quoteResult.quote.amountVnd) ||
          quoteResult.quote.amountVnd < 0
        ) {
          throw new ShippingQuoteRequiredError(
            quoteResult.status === "UNAVAILABLE" ? quoteResult.reason : undefined,
          );
        }

        const shippingFeeVnd = quoteResult.quote.amountVnd;
        const totalVnd = checkedAddVnd(subtotalVnd, shippingFeeVnd);
        const { createdAt, sequenceValue } = await deps.orderRepository.getNextOrderNumberParts(
          transaction,
        );
        const orderNumber = formatOrderNumber(createdAt, sequenceValue);
        const paymentStatus = input.paymentMethod === "bank_transfer" ? "pending" : "unpaid";

        const order = await deps.orderRepository.insertOrder(transaction, {
          userId: ownership.userId,
          orderNumber,
          customerName: input.customer.name,
          phone: input.customer.phone,
          email: input.customer.email ?? null,
          address: input.customer.address,
          note: input.customer.note ?? null,
          subtotalVnd,
          shippingFeeVnd,
          totalVnd,
          paymentMethod: input.paymentMethod,
          paymentStatus,
          orderStatus: "pending",
          createdAt,
          updatedAt: createdAt,
        });

        const orderItems = pendingItems.map((item) => ({ ...item, orderId: order.id }));
        await deps.orderRepository.insertOrderItems(transaction, orderItems);
        await deps.inventoryRepository.reserveInventory(transaction, input.items);
        await deps.orderRepository.insertInitialStatus(transaction, order.id);

        const dto = mapOrderToDto(order);
        if (input.paymentMethod === "bank_transfer" && bankConfig.enabled) {
          const transferReference = buildTransferReference(order.orderNumber);
          const vietQrPayload = buildVietQrPayload({
            bankBin: bankConfig.bankBin,
            accountNumber: bankConfig.accountNumber,
            amountVnd: order.totalVnd,
            orderNumber: order.orderNumber,
          });
          dto.bankTransfer = {
            bankName: bankConfig.bankName,
            accountNumber: bankConfig.accountNumber,
            accountHolder: bankConfig.accountHolder,
            amountVnd: order.totalVnd,
            transferReference,
            vietQrPayload,
          };
          await deps.orderRepository.insertOrderFulfillmentSnapshot?.(transaction, {
            orderId: order.id,
            bankName: bankConfig.bankName,
            bankAccountNumber: bankConfig.accountNumber,
            bankAccountHolder: bankConfig.accountHolder,
            transferReference,
            vietqrPayload: vietQrPayload,
          });
        }
        return dto;
      });
    },
  };
}
