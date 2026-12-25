import { describe, expect, it } from "vitest";
import { cleanJpeg, readPhoto } from "@/modules/tenancy/photo";
import { testJpeg } from "./test-jpeg";

describe("website photos (Phase 82)", () => {
  it("takes out camera data, comments and everything after the end, and keeps the picture", () => {
    const dirty = testJpeg({ secret: "GPS 29.10 75.96" });
    const clean = cleanJpeg(dirty)!;
    expect(dirty.includes("GPS 29.10")).toBe(true);
    expect(clean.includes("GPS 29.10")).toBe(false);
    expect(clean.includes("MPF")).toBe(false);
    expect(clean.equals(testJpeg())).toBe(true);
    // Cleaning again changes nothing, so the stored hash is stable.
    expect(cleanJpeg(clean)!.equals(clean)).toBe(true);
  });

  it("refuses a cut-off or other file without reading past the end", () => {
    const whole = testJpeg();
    for (let cut = 0; cut < whole.length; cut++)
      expect(readPhoto(whole.subarray(0, cut)).ok).toBe(false);
    expect(readPhoto(Buffer.from("<svg onload=alert(1)>"))).toEqual({
      ok: false,
      reason: "type",
    });
  });

  it("checks the size of the file and the picture", () => {
    expect(readPhoto(testJpeg({ width: 3000 }))).toEqual({
      ok: false,
      reason: "dimensions",
    });
    expect(readPhoto(testJpeg({ data: 410 * 1024 }))).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(readPhoto(testJpeg({ width: 1600 })).ok).toBe(true);
  });
});
