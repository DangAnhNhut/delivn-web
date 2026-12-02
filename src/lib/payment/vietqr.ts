import QRCode from "qrcode";

export type VietQrPayloadInput = {
  bankBin: string;
  accountNumber: string;
  amountVnd: number;
  orderNumber: string;
};

function tlv(tag: string, value: string): string {
  const byteLen = new TextEncoder().encode(value).length;
  return `${tag}${String(byteLen).padStart(2, "0")}${value}`;
}

export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  const bytes = new TextEncoder().encode(input);
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildTransferReference(orderNumber: string): string {
  return `DELIVN ${orderNumber.trim()}`.slice(0, 50);
}

/**
 * Builds an EMVCo / NAPAS 247 VietQR payload string locally without external API calls.
 */
export function buildVietQrPayload(input: VietQrPayloadInput): string {
  if (!/^\d{6}$/.test(input.bankBin)) {
    throw new Error("Invalid NAPAS bank BIN.");
  }
  if (!/^[A-Za-z0-9]{4,34}$/.test(input.accountNumber)) {
    throw new Error("Invalid bank account number.");
  }
  if (!Number.isInteger(input.amountVnd) || input.amountVnd <= 0) {
    throw new Error("VietQR amount must be a positive integer VND.");
  }
  const reference = buildTransferReference(input.orderNumber);

  // Tag 38: Merchant Account Information (NAPAS 247 / VietQR)
  const beneficiary = `${tlv("00", input.bankBin)}${tlv("01", input.accountNumber)}`;
  const merchantAccount = `${tlv("00", "A000000727")}${tlv("01", beneficiary)}${tlv("02", "QRIBFTTA")}`;

  // Tag 62: Additional Data Field Template (Purpose / Order Reference)
  const additionalData = tlv("08", reference);

  const body =
    tlv("00", "01") + // Payload Format Indicator
    tlv("01", "12") + // Dynamic QR (one-time per order)
    tlv("38", merchantAccount) +
    tlv("53", "704") + // VND currency code
    tlv("54", String(input.amountVnd)) +
    tlv("58", "VN") +
    tlv("62", additionalData) +
    "6304"; // CRC tag + length

  return `${body}${crc16Ccitt(body)}`;
}

export async function renderVietQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 220,
  });
}

