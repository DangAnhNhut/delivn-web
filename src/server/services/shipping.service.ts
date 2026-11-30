import { calculateSimplifiedShipping } from "@/lib/shipping/simplified-shipping";

/**
 * DELIVN SIMPLIFIED SHIPPING QUOTE ARCHITECTURE
 *
 * - Nationwide delivery (Vietnam).
 * - subtotal < 1,000,000 VND -> 0 VND ("Miễn phí vận chuyển").
 * - subtotal >= 1,000,000 VND -> 25,000 VND ("Phí vận chuyển").
 * - Carrier-agnostic: DELIVN selects an appropriate carrier during order fulfillment.
 */

export type ShippingQuoteStatus =
  | "NOT_REQUESTED"
  | "LOADING"
  | "QUOTED"
  | "UNAVAILABLE"
  | "ERROR";

export type ShippingQuoteRequest = Readonly<{
  subtotalVnd: number;
  address: string;
  provinceCode?: string;
  communeCode?: string;
  addressDetail?: string;
  weightGrams?: number;
}>;

export type ShippingQuote = Readonly<{
  amountVnd: number;
  providerId: string;
  providerName: string;
  destination: Readonly<{
    address: string;
    provinceCode?: string;
    communeCode?: string;
  }>;
  weightGrams: number;
  orderValueVnd: number;
  quotedAt: string;
}>;

export type ShippingQuoteResult =
  | { status: "QUOTED"; quote: ShippingQuote }
  | { status: "UNAVAILABLE"; reason: string }
  | { status: "ERROR"; message: string };

export interface ShippingQuoteProvider {
  readonly id: string;
  readonly name: string;
  quote(request: ShippingQuoteRequest): Promise<ShippingQuoteResult> | ShippingQuoteResult;
}

/**
 * Default provider when real carrier credentials (GHN, J&T) are not yet configured.
 * Safely rejects quotes so checkout cannot complete with a 0 VND development stub.
 */
export class NullShippingQuoteProvider implements ShippingQuoteProvider {
  readonly id = "none";
  readonly name = "Chưa kết nối đơn vị vận chuyển";

  quote(request: ShippingQuoteRequest): ShippingQuoteResult {
    void request;
    return {
      status: "UNAVAILABLE",
      reason:
        "Phí vận chuyển cần được xác định theo địa chỉ nhận hàng và biểu phí thực tế của đơn vị vận chuyển trước khi hoàn tất đơn hàng.",
    };
  }
}

/**
 * Controlled test provider ONLY permitted in test / E2E environments.
 * Guarded against any use in production.
 */
export class FakeTestShippingQuoteProvider implements ShippingQuoteProvider {
  readonly id = "fake-test-carrier";
  readonly name = "Đơn vị vận chuyển thử nghiệm";

  constructor(private readonly fixedAmountVnd = 30_000) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "CRITICAL: FakeTestShippingQuoteProvider is strictly forbidden in production.",
      );
    }
    if (process.env.NODE_ENV !== "test") {
      if (process.env.DELIVN_ENABLE_DEMO_SEED !== "true") {
        throw new Error(
          "CRITICAL: FakeTestShippingQuoteProvider requires DELIVN_ENABLE_DEMO_SEED=true.",
        );
      }
      const dbUrl = process.env.DATABASE_URL || process.env.DELIVN_E2E_DATABASE_URL || "";
      if (!dbUrl.includes("delivn_e2e")) {
        throw new Error(
          "CRITICAL: FakeTestShippingQuoteProvider requires delivn_e2e database.",
        );
      }
    }
    if (fixedAmountVnd <= 0) {
      throw new Error("Test shipping quote amount must be strictly positive (> 0 VND).");
    }
  }

  quote(request: ShippingQuoteRequest): ShippingQuoteResult {
    return {
      status: "QUOTED",
      quote: {
        amountVnd: this.fixedAmountVnd,
        providerId: this.id,
        providerName: this.name,
        destination: {
          address: request.address,
          provinceCode: request.provinceCode,
          communeCode: request.communeCode,
        },
        weightGrams: request.weightGrams ?? 500,
        orderValueVnd: request.subtotalVnd,
        quotedAt: new Date().toISOString(),
      },
    };
  }
}

export class ShippingQuoteService {
  constructor(private readonly provider: ShippingQuoteProvider = resolveActiveProvider()) {}

  async getQuote(request: ShippingQuoteRequest): Promise<ShippingQuoteResult> {
    if (!request.address || !request.address.trim()) {
      return {
        status: "UNAVAILABLE",
        reason: "Vui lòng cung cấp địa chỉ nhận hàng hợp lệ để tính phí vận chuyển.",
      };
    }
    if (request.subtotalVnd <= 0) {
      return {
        status: "UNAVAILABLE",
        reason: "Giá trị đơn hàng phải lớn hơn 0 VND.",
      };
    }
    return this.provider.quote(request);
  }
}

export class SimplifiedShippingQuoteProvider implements ShippingQuoteProvider {
  readonly id = "delivn-simplified-shipping";
  readonly name = "Giao hàng toàn quốc DELIVN";

  quote(request: ShippingQuoteRequest): ShippingQuoteResult {
    const { amountVnd } = calculateSimplifiedShipping(request.subtotalVnd);
    return {
      status: "QUOTED",
      quote: {
        amountVnd,
        providerId: this.id,
        providerName: this.name,
        destination: {
          address: request.address,
          provinceCode: request.provinceCode,
          communeCode: request.communeCode,
        },
        weightGrams: request.weightGrams ?? 500,
        orderValueVnd: request.subtotalVnd,
        quotedAt: new Date().toISOString(),
      },
    };
  }
}

export function resolveActiveProvider(options?: { forceNull?: boolean }): ShippingQuoteProvider {
  if (options?.forceNull) {
    return new NullShippingQuoteProvider();
  }
  // If explicitly configured for test in non-production E2E:
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.DELIVN_ENABLE_DEMO_SEED === "true" &&
    process.env.DELIVN_TEST_SHIPPING_RATE_VND
  ) {
    const dbUrl = process.env.DATABASE_URL || process.env.DELIVN_E2E_DATABASE_URL || "";
    if (dbUrl.includes("delivn_e2e")) {
      const rate = Number(process.env.DELIVN_TEST_SHIPPING_RATE_VND);
      return new FakeTestShippingQuoteProvider(Number.isFinite(rate) && rate > 0 ? rate : 30_000);
    }
  }
  return new SimplifiedShippingQuoteProvider();
}

export function createDefaultShippingQuoteService(
  provider: ShippingQuoteProvider = resolveActiveProvider(),
): ShippingQuoteService {
  return new ShippingQuoteService(provider);
}
