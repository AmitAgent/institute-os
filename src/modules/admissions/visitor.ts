import { createHmac } from "node:crypto";

/**
 * Who is posting, as far as rate limiting needs to know (ADR-0008). Raw network addresses and phone numbers are
 * never stored: a keyed hash is, so the counter table holds no personal data and cannot be reversed without the key.
 */

/**
 * The address a request came from, taken from the proxy's headers. The RIGHT-most `x-forwarded-for` entry is the
 * one our own proxy added; entries to its left can be written by the visitor, so they are not trusted. Returns
 * null when there is nothing usable, and the caller then skips the per-address limit rather than sharing one
 * bucket between every visitor.
 */
export function clientAddressFromHeaders(headers: {
  get(name: string): string | null;
}): string | null {
  const forwarded = headers.get("x-forwarded-for");
  const candidate = forwarded
    ? forwarded.split(",").at(-1)?.trim()
    : headers.get("x-real-ip")?.trim();
  if (!candidate || candidate.length > 64) return null;
  return /^[0-9A-Fa-f:.]+$/.test(candidate) ? candidate.toLowerCase() : null;
}

/** A stable, non-reversible token for a value, scoped to a purpose so the same value in two buckets differs. */
export function hashForBucket(
  secret: string,
  purpose: string,
  value: string,
): string {
  return createHmac("sha256", secret)
    .update(`${purpose}\u0000${value}`)
    .digest("hex")
    .slice(0, 40);
}

/** Digits only, and the last ten when longer, so "+91 98765-43210" and "9876543210" count as one number. */
export function normalisePhoneForBucket(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}
