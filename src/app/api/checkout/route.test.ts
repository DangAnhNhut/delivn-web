import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createOrder: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getSessionFromHeaders: mocks.getSession }));
vi.mock("@/server/services/checkout.service", () => ({
  createCheckoutService: () => ({ createOrder: mocks.createOrder }),
}));

import { PriceChangedError, ShippingQuoteRequiredError } from "@/server/errors/commerce-error";
import { POST } from "./route";

const payload = {
  customer: { name: "Nguyen Van A", phone: "0912345678", address: "1 Duong Ca Phe" },
  paymentMethod: "cod",
  expectedSubtotalVnd: 173_000,
  items: [
    {
      variantId: "00000000-0000-4000-8000-000000000001",
      quantity: 1,
      expectedUnitPriceVnd: 173_000,
    },
  ],
  userId: "00000000-0000-4000-8000-000000000999",
};

describe("POST /api/checkout ownership", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects anonymous requests before parsing or commerce work", async () => {
    mocks.getSession.mockResolvedValue(null);
    const request = new Request("http://local/api/checkout", { method: "POST", body: "not-json" });
    const response = await POST(request);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "AUTHENTICATION_REQUIRED" } });
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("uses only the validated session user for ownership", async () => {
    const userId = "00000000-0000-4000-8000-000000000077";
    mocks.getSession.mockResolvedValue({ user: { id: userId } });
    mocks.createOrder.mockResolvedValue({ id: userId });
    const response = await POST(new Request("http://local/api/checkout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }));
    expect(response.status).toBe(201);
    expect(mocks.createOrder).toHaveBeenCalledWith(expect.not.objectContaining({ userId: payload.userId }), { userId });
  });

  it("returns HTTP 422 when shipping quote is required", async () => {
    const userId = "00000000-0000-4000-8000-000000000077";
    mocks.getSession.mockResolvedValue({ user: { id: userId } });
    mocks.createOrder.mockRejectedValue(new ShippingQuoteRequiredError());
    const response = await POST(new Request("http://local/api/checkout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "SHIPPING_QUOTE_REQUIRED" } });
  });

  it("returns HTTP 409 PRICE_CHANGED when server detects price mismatch", async () => {
    const userId = "00000000-0000-4000-8000-000000000077";
    mocks.getSession.mockResolvedValue({ user: { id: userId } });
    mocks.createOrder.mockRejectedValue(new PriceChangedError());
    const response = await POST(new Request("http://local/api/checkout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "PRICE_CHANGED" } });
  });

  it("returns HTTP 400 when required expected pricing fields are missing", async () => {
    const userId = "00000000-0000-4000-8000-000000000077";
    mocks.getSession.mockResolvedValue({ user: { id: userId } });
    const missingSubtotalPayload = {
      customer: payload.customer,
      paymentMethod: payload.paymentMethod,
      items: payload.items,
    };
    const response = await POST(new Request("http://local/api/checkout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(missingSubtotalPayload),
    }));
    expect(response.status).toBe(400);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("fails closed with HTTP 503 ORDER_SUBMISSION_DISABLED when order submission gate is disabled", async () => {
    const prevDisable = process.env.DELIVN_TEST_DISABLE_ORDER_SUBMISSION;
    process.env.DELIVN_TEST_DISABLE_ORDER_SUBMISSION = "true";
    try {
      const userId = "00000000-0000-4000-8000-000000000077";
      mocks.getSession.mockResolvedValue({ user: { id: userId } });
      const response = await POST(new Request("http://local/api/checkout", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      }));
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ error: { code: "ORDER_SUBMISSION_DISABLED" } });
      expect(mocks.createOrder).not.toHaveBeenCalled();
    } finally {
      if (prevDisable === undefined) delete process.env.DELIVN_TEST_DISABLE_ORDER_SUBMISSION;
      else process.env.DELIVN_TEST_DISABLE_ORDER_SUBMISSION = prevDisable;
    }
  });
});
