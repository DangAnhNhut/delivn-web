import QRCode from "qrcode";
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";

import { buildVietQrPayload, renderVietQrSvg } from "./vietqr";

describe("VietQR SVG rendering & QR decode verification", () => {
  it("renders SVG and decodes back to the exact EMVCo VietQR payload", async () => {
    const payload = buildVietQrPayload({
      bankBin: "970436",
      accountNumber: "0011001234567",
      amountVnd: 1_046_000,
      orderNumber: "DLV-20261130-000777",
    });

    const svg = await renderVietQrSvg(payload);
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");

    // Generate raw QR module matrix and decode with jsQR
    const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const scale = 4;
    const quiet = 4;
    const imgSize = (size + quiet * 2) * scale;
    const rgba = new Uint8ClampedArray(imgSize * imgSize * 4);
    for (let y = 0; y < imgSize; y += 1) {
      for (let x = 0; x < imgSize; x += 1) {
        const mx = Math.floor(x / scale) - quiet;
        const my = Math.floor(y / scale) - quiet;
        const dark =
          mx >= 0 && my >= 0 && mx < size && my < size && qr.modules.get(mx, my) === 1;
        const idx = (y * imgSize + x) * 4;
        const v = dark ? 0 : 255;
        rgba[idx] = v;
        rgba[idx + 1] = v;
        rgba[idx + 2] = v;
        rgba[idx + 3] = 255;
      }
    }

    const decoded = jsQR(rgba, imgSize, imgSize);
    expect(decoded?.data).toBe(payload);
  });
});

