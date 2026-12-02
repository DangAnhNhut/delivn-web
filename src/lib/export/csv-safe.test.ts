import { describe, expect, it } from "vitest";

import { buildUtf8BomCsv, sanitizeCsvCell } from "./csv-safe";

describe("safe CSV export", () => {
  it("neutralizes formula injection triggers", () => {
    expect(sanitizeCsvCell("=CMD('calc')")).toBe("'=CMD('calc')");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell("-2+3")).toBe("'-2+3");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
  });

  it("includes UTF-8 BOM and preserves numeric currency values", () => {
    const csv = buildUtf8BomCsv(
      ["Mã đơn", "Tổng tiền"],
      [["DLV-1", 1046000]],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("DLV-1,1046000");
  });
});

