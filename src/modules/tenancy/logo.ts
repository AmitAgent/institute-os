import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { DbExecutor } from "@/modules/audit";

/**
 * Logo files (Phase 81, ADR-0093). The type comes from the file's first bytes, never its name. PNG and JPEG only: the
 * report card PDF can print both, and neither can carry a script (an SVG can).
 */
export const LOGO_MAX_BYTES = 200 * 1024;
export const LOGO_MAX_SIDE = 2000;

export type LogoFile = {
  bytes: Buffer;
  contentType: "image/png" | "image/jpeg";
  sha256: string;
  path: string;
};
export type LogoProblem = "empty" | "too_large" | "type" | "dimensions";

function pngSize(b: Buffer): [number, number] | null {
  const magic = "89504e470d0a1a0a";
  if (b.length < 33 || b.subarray(0, 8).toString("hex") !== magic) return null;
  if (b.toString("latin1", 12, 16) !== "IHDR") return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** Walks the JPEG's segments to the frame header, which holds the size. */
export function jpegSize(b: Buffer): [number, number] | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const frame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

export function readLogo(
  input: Uint8Array,
): { ok: true; logo: LogoFile } | { ok: false; reason: LogoProblem } {
  const bytes = Buffer.from(input);
  if (!bytes.length) return { ok: false, reason: "empty" };
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, reason: "too_large" };
  const png = pngSize(bytes);
  const size = png ?? jpegSize(bytes);
  if (!size) return { ok: false, reason: "type" };
  if (size.some((side) => side < 1 || side > LOGO_MAX_SIDE))
    return { ok: false, reason: "dimensions" };
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    ok: true,
    logo: {
      bytes,
      sha256,
      contentType: png ? "image/png" : "image/jpeg",
      path: `/branding/logo/${sha256}.${png ? "png" : "jpg"}`,
    },
  };
}

const PATH = /^\/branding\/logo\/([0-9a-f]{64})\.(?:png|jpg)$/;
export const isUploadedLogo = (path: string | null) =>
  path !== null && PATH.test(path);

/** The uploaded logo behind a `logo_path`, for this institute only; null for any other path. */
export async function loadLogo(
  db: DbExecutor,
  tenantId: string,
  logoPath: string | null,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  const sha256 = logoPath ? PATH.exec(logoPath)?.[1] : undefined;
  if (!sha256) return null;
  const il = schema.instituteLogos;
  const [row] = await db
    .select({ bytes: il.bytes, contentType: il.contentType })
    .from(il)
    .where(and(eq(il.tenantId, tenantId), eq(il.sha256, sha256)));
  return row ?? null;
}

/** The image as an HTTP answer. It is only ever an image: no sniffing, no scripts, nothing embedded. */
export function logoResponse(
  logo: { bytes: Buffer; contentType: string } | null,
  cache: string,
): Response {
  if (!logo)
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "Content-Type": logo.contentType,
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
