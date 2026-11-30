import { describe, expect, it } from "vitest";

import { buildTransferReference, buildVietQrPayload, crc16Ccitt } from "./vietqr";

describe("VietQR local EMVCo payload generator", () => {
  it("builds a valid EMVCo NAPAS 247 VietQR string with authoritative amount, order ref, and CRC16", () => {
    const payload = buildVietQrPayload({
      bankBin: "970436",
      accountNumber: "0011001234567",
      amountVnd: 1_046_000,
      orderNumber: "DLV-20261130-000001",
    });

    expect(payload).toContain("A000000727");
    expect(payload).toContain("970436");
    expect(payload).toContain("0011001234567");
    expect(payload).toContain("5303704"); // VND
    expect(payload).toContain("54071046000"); // 1046000
    expect(payload).toContain(buildTransferReference("DLV-20261130-000001"));

    const bodyWithoutCrc = payload.slice(0, -4);
    const actualCrc = payload.slice(-4);
    expect(actualCrc).toBe(crc16Ccitt(bodyWithoutCrc));
  });

  it("rejects invalid bank BIN, account number, or non-positive amount", () => {
    expect(() =>
      buildVietQrPayload({
        bankBin: "9704",
        accountNumber: "0011001234567",
        amountVnd: 100_000,
        orderNumber: "DLV-1",
      }),
    ).toThrow();

    expect(() =>
      buildVietQrPayload({
        bankBin: "970436",
        accountNumber: "0011001234567",
        amountVnd: 0,
        orderNumber: "DLV-1",
      }),
    ).toThrow();
  });
});

