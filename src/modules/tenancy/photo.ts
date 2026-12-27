import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import { WEBSITE_PHOTO_MAX_BYTES } from "@/lib/db/schema";
import type { DbExecutor } from "@/modules/audit";
import { jpegSize } from "./logo";

/**
 * Website photos (Phase 82, ADR-0094). A phone writes the place, the time and the phone's model into each photo, and
 * these files are public, so everything that is not the picture itself is taken out before a photo is stored.
 */
export const PHOTO_MAX_SIDE = 2400;

export type PhotoProblem = "empty" | "type" | "too_large" | "dimensions";

/** Segments kept: JFIF, colour profile and Adobe colour information. All other "APP" blocks and comments go. */
const KEEP = new Set([0xe0, 0xe2, 0xee]);

/** The same picture without camera data, comments, or anything after its end; null when it is not a whole JPEG. */
export function cleanJpeg(b: Buffer): Buffer | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.subarray(0, 2)];
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(at, at + 2));
      return Buffer.concat(parts);
    }
    if (at + 4 > b.length) return null;
    const length = b.readUInt16BE(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > b.length) return null;
    const app = marker >= 0xe0 && marker <= 0xef;
    // "MPF" in APP2 points to more pictures after the end, which are cut off.
    const more =
      marker === 0xe2 && b.toString("latin1", at + 4, at + 7) === "MPF";
    const keep = app ? KEEP.has(marker) && !more : marker !== 0xfe;
    if (marker === 0xda)
      // The picture's data runs to the next marker (FF 00 is data, FF D0 to D7 are restarts).
      while (end + 1 < b.length) {
        const next = b[end + 1]!;
        if (
          b[end] === 0xff &&
          next !== 0 &&
          next !== 0xff &&
          !(next >= 0xd0 && next <= 0xd7)
        )
          break;
        end += 1;
      }
    if (keep) parts.push(b.subarray(at, end));
    at = end;
  }
  return null;
}

export type PhotoFile = { bytes: Buffer; sha256: string };

export function readPhoto(
  input: Uint8Array,
): { ok: true; photo: PhotoFile } | { ok: false; reason: PhotoProblem } {
  if (!input.length) return { ok: false, reason: "empty" };
  const bytes = cleanJpeg(Buffer.from(input));
  const size = bytes && jpegSize(bytes);
  if (!bytes || !size) return { ok: false, reason: "type" };
  if (bytes.length > WEBSITE_PHOTO_MAX_BYTES)
    return { ok: false, reason: "too_large" };
  if (size.some((side) => side < 1 || side > PHOTO_MAX_SIDE))
    return { ok: false, reason: "dimensions" };
  return {
    ok: true,
    photo: { bytes, sha256: createHash("sha256").update(bytes).digest("hex") },
  };
}

export const photoPath = (sha256: string) => `/branding/photos/${sha256}.jpg`;

export const signInPhotoPath = (sha256: string) =>
  `/branding/sign-in/${sha256}.jpg`;

/** The sign-in photo (Phase 93) by its file name, for this institute only, or null. */
export async function loadSignInPhoto(
  db: DbExecutor,
  tenantId: string,
  file: string,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  const sha256 = /^([0-9a-f]{64})\.jpg$/.exec(file)?.[1];
  if (!sha256) return null;
  const sp = schema.instituteSignInPhotos;
  const [row] = await db
    .select({ bytes: sp.bytes })
    .from(sp)
    .where(and(eq(sp.tenantId, tenantId), eq(sp.sha256, sha256)));
  return row ? { bytes: row.bytes, contentType: "image/jpeg" } : null;
}

/** One photo of this institute by its file name (`<sha256>.jpg`), or null. */
export async function loadPhoto(
  db: DbExecutor,
  tenantId: string,
  file: string,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  const sha256 = /^([0-9a-f]{64})\.jpg$/.exec(file)?.[1];
  if (!sha256) return null;
  const wp = schema.websitePhotos;
  const [row] = await db
    .select({ bytes: wp.bytes })
    .from(wp)
    .where(and(eq(wp.tenantId, tenantId), eq(wp.sha256, sha256)));
  return row ? { bytes: row.bytes, contentType: "image/jpeg" } : null;
}
