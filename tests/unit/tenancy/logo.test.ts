import { describe, expect, it } from "vitest";
import { isUploadedLogo, readLogo } from "@/modules/tenancy/logo";

/** A JPEG's first segments: start, an APP0 block, then the frame header with the size. */
const jpeg = (width: number, height: number) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]),
    Buffer.from([height >> 8, height & 255, width >> 8, width & 255]),
    Buffer.alloc(16),
  ]);

describe("logo files (Phase 81)", () => {
  it("reads a JPEG's size from its frame header", () => {
    const ok = readLogo(jpeg(300, 200));
    expect(ok).toMatchObject({ ok: true, logo: { contentType: "image/jpeg" } });
    expect(readLogo(jpeg(3000, 200))).toEqual({
      ok: false,
      reason: "dimensions",
    });
    expect(readLogo(jpeg(300, 0))).toEqual({ ok: false, reason: "dimensions" });
  });

  it("refuses broken and other files without reading past the end", () => {
    const whole = jpeg(300, 200);
    for (let cut = 1; cut < 17; cut++)
      expect(readLogo(whole.subarray(0, cut)).ok).toBe(false);
    expect(readLogo(new Uint8Array())).toEqual({ ok: false, reason: "empty" });
    expect(readLogo(Buffer.from("<svg onload=alert(1)>"))).toEqual({
      ok: false,
      reason: "type",
    });
  });

  it("tells an uploaded logo from one that ships with the app", () => {
    expect(isUploadedLogo(`/branding/logo/${"a".repeat(64)}.png`)).toBe(true);
    for (const path of [null, "/tenants/x/logo.png", "/branding/logo/../x.png"])
      expect(isUploadedLogo(path)).toBe(false);
  });
});
