export type BankTransferConfig =
  | { readonly enabled: false }
  | {
      readonly enabled: true;
      readonly bankBin: string;
      readonly bankName: string;
      readonly accountNumber: string;
      readonly accountHolder: string;
    };

function nonEmpty(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getBankTransferConfig(): BankTransferConfig {
  if (process.env.DELIVN_BANK_TRANSFER_ENABLED !== "true") {
    return { enabled: false };
  }

  const bankBin = nonEmpty(process.env.DELIVN_BANK_BIN);
  const bankName = nonEmpty(process.env.DELIVN_BANK_NAME);
  const accountNumber = nonEmpty(process.env.DELIVN_BANK_ACCOUNT_NUMBER);
  const accountHolder = nonEmpty(process.env.DELIVN_BANK_ACCOUNT_HOLDER);

  if (
    !bankBin ||
    !/^\d{6}$/.test(bankBin) ||
    !bankName ||
    !accountNumber ||
    !/^[A-Za-z0-9]{4,34}$/.test(accountNumber) ||
    !accountHolder
  ) {
    return { enabled: false };
  }

  return {
    enabled: true,
    bankBin,
    bankName,
    accountNumber,
    accountHolder,
  };
}

