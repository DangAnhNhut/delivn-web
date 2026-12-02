import { describe, expect, it } from "vitest";

import { CheckoutValidationError } from "@/server/errors/commerce-error";
import { parseFilterBoundary, validateSafeTrackingUrl } from "./admin-order.service";

describe("admin-order service helpers", () => {
  it("parses inclusive Vietnam UTC+7 boundaries for YYYY-MM-DD filters and rejects invalid dates", () => {
    expect(parseFilterBoundary("2026-12-02", "start").toISOString()).toBe("2026-12-01T17:00:00.000Z");
    expect(parseFilterBoundary("2026-12-02", "end").toISOString()).toBe("2026-12-02T16:59:59.999Z");
    expect(parseFilterBoundary("2026-12-02T10:30:00.000Z", "end").toISOString()).toBe(
      "2026-12-02T10:30:00.000Z",
    );
    expect(() => parseFilterBoundary("not-a-date", "start")).toThrow(CheckoutValidationError);
  });

  it("enforces HTTPS-only tracking URLs", () => {
    expect(validateSafeTrackingUrl("https://tracking.example/123")).toBe(
      "https://tracking.example/123",
    );
    expect(validateSafeTrackingUrl("")).toBeNull();
    expect(() => validateSafeTrackingUrl("http://insecure.example/123")).toThrow(
      CheckoutValidationError,
    );
  });
});

