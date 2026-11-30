import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("POST /api/shipping/quote", () => {
  it("returns 0 VND free shipping for subtotal < 1.000.000 VND and 25.000 VND for >= 1.000.000 VND", async () => {
    const makeReq = (subtotalVnd: number) =>
      new Request("http://localhost/api/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subtotalVnd,
          address: "123 Đường ABC, Phường Bến Nghé, Thành phố Hồ Chí Minh, Việt Nam",
          provinceCode: "79",
          communeCode: "26740",
        }),
      });

    const under1M = await POST(makeReq(999_999));
    expect(under1M.status).toBe(200);
    expect(await under1M.json()).toMatchObject({
      status: "QUOTED",
      quote: { amountVnd: 0, providerId: "delivn-simplified-shipping" },
    });

    const exactly1M = await POST(makeReq(1_000_000));
    expect(exactly1M.status).toBe(200);
    expect(await exactly1M.json()).toMatchObject({
      status: "QUOTED",
      quote: { amountVnd: 25_000, providerId: "delivn-simplified-shipping" },
    });

    const above1M = await POST(makeReq(1_021_000));
    expect(above1M.status).toBe(200);
    expect(await above1M.json()).toMatchObject({
      status: "QUOTED",
      quote: { amountVnd: 25_000, providerId: "delivn-simplified-shipping" },
    });
  });

  it("returns 400 INVALID_JSON with no-store when payload is malformed JSON", async () => {
    const request = new Request("http://localhost/api/shipping/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "invalid-json",
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const data = await response.json();
    expect(data.status).toBe("ERROR");
    expect(data.code).toBe("INVALID_JSON");
  });
});
