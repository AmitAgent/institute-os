import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Checks a webhook's `X-Hub-Signature-256: sha256=<hex>` header: HMAC-SHA256 of the RAW body with the app secret,
 * compared in constant time (Phase 25B.2, ADR-0032). Missing secret, header or a malformed value: false.
 */
export function signatureValid(
  rawBody: string | Uint8Array,
  header: string | null,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/.exec(header.trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(match[1]!, "hex"), expected);
}
