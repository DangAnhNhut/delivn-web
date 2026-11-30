export class CommerceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ServerConfigurationError extends CommerceError {
  constructor() {
    super("SERVER_CONFIGURATION_ERROR", "Server configuration is unavailable.", 500);
  }
}

export class CheckoutValidationError extends CommerceError {
  constructor(message = "Checkout input is invalid.", details?: unknown) {
    super("VALIDATION_ERROR", message, 400, details);
  }
}

export class MoneyLimitError extends CommerceError {
  constructor() {
    super(
      "ORDER_VALUE_LIMIT_EXCEEDED",
      "Order value exceeds supported limits.",
      422,
    );
  }
}

export class ItemUnavailableError extends CommerceError {
  constructor() {
    super("ITEM_UNAVAILABLE", "One or more items are unavailable.", 409);
  }
}

export class InsufficientInventoryError extends CommerceError {
  constructor() {
    super("INSUFFICIENT_INVENTORY", "Insufficient inventory.", 409);
  }
}

export class PriceChangedError extends CommerceError {
  constructor(
    message = "Giá một số sản phẩm trong giỏ hàng đã thay đổi. Vui lòng kiểm tra và xác nhận lại giá mới trước khi đặt hàng.",
  ) {
    super("PRICE_CHANGED", message, 409);
  }
}

export class ShippingQuoteRequiredError extends CommerceError {
  constructor(
    message = "Vui lòng cung cấp địa chỉ nhận hàng hợp lệ để xác nhận phí vận chuyển trước khi hoàn tất đơn hàng.",
  ) {
    super("SHIPPING_QUOTE_REQUIRED", message, 422);
  }
}

export class UnauthorizedPaymentConfirmationError extends CommerceError {
  constructor() {
    super(
      "UNAUTHORIZED_PAYMENT_CONFIRMATION",
      "Chỉ quản trị viên được phân quyền mới có thể xác nhận thanh toán.",
      403,
    );
  }
}

export class DuplicatePaymentConfirmationError extends CommerceError {
  constructor() {
    super(
      "DUPLICATE_PAYMENT_CONFIRMATION",
      "Đơn hàng này đã được xác nhận thanh toán trước đó.",
      409,
    );
  }
}

export class PaymentAmountMismatchError extends CommerceError {
  constructor(
    public readonly discrepancy: "UNDERPAID" | "OVERPAID",
    expectedAmountVnd: number,
    actualReceivedVnd: number,
  ) {
    super(
      "PAYMENT_AMOUNT_MISMATCH",
      `Số tiền thực nhận (${actualReceivedVnd}) không khớp tổng tiền đơn hàng (${expectedAmountVnd}).`,
      422,
      { discrepancy, expectedAmountVnd, actualReceivedVnd },
    );
  }
}

export class OrderNotConfirmableError extends CommerceError {
  constructor(message = "Đơn hàng không ở trạng thái hợp lệ để xác nhận thanh toán.") {
    super("ORDER_NOT_CONFIRMABLE", message, 409);
  }
}

export class SeedConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedConfigurationError";
  }
}

export class SeedIdentityConflictError extends Error {
  constructor(identity: string) {
    super(`Development seed identity conflict: ${identity}. Existing data was not changed.`);
    this.name = "SeedIdentityConflictError";
  }
}
