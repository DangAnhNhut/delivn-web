import { afterEach, describe, expect, it } from "vitest";

import { getBankTransferConfig } from "./bank-transfer";

const ENV_KEYS = [
  "DELIVN_BANK_TRANSFER_ENABLED",
  "DELIVN_BANK_BIN",
  "DELIVN_BANK_NAME",
  "DELIVN_BANK_ACCOUNT_NUMBER",
  "DELIVN_BANK_ACCOUNT_HOLDER",
] as const;

describe("getBankTransferConfig", () => {
  const snapshot = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (snapshot[k] === undefined) delete process.env[k];
      else process.env[k] = snapshot[k];
    }
  });

  it("is disabled by default when env vars are unset", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    expect(getBankTransferConfig()).toEqual({ enabled: false });
  });

  it("remains disabled when enabled=true but required bank fields are missing or invalid", () => {
    process.env.DELIVN_BANK_TRANSFER_ENABLED = "true";
    process.env.DELIVN_BANK_BIN = "123"; // invalid BIN
    process.env.DELIVN_BANK_NAME = "Demo Bank";
    process.env.DELIVN_BANK_ACCOUNT_NUMBER = "123456789";
    process.env.DELIVN_BANK_ACCOUNT_HOLDER = "CONG TY DELIVN";
    expect(getBankTransferConfig()).toEqual({ enabled: false });
  });

  it("returns verified config only when enabled=true and all fields are valid", () => {
    process.env.DELIVN_BANK_TRANSFER_ENABLED = "true";
    process.env.DELIVN_BANK_BIN = "970436";
    process.env.DELIVN_BANK_NAME = "Vietcombank (Synthetic Test)";
    process.env.DELIVN_BANK_ACCOUNT_NUMBER = "0011001234567";
    process.env.DELIVN_BANK_ACCOUNT_HOLDER = "CONG TY TNHH DELIVN";

    expect(getBankTransferConfig()).toEqual({
      enabled: true,
      bankBin: "970436",
      bankName: "Vietcombank (Synthetic Test)",
      accountNumber: "0011001234567",
      accountHolder: "CONG TY TNHH DELIVN",
    });
  });
});

