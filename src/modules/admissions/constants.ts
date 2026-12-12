/**
 * Limits for the public admission enquiry (Phase 09, ADR-0008). The database has matching CHECK constraints
 * (migration 0006); these give families a readable message first.
 */
export const MAX_NAME_LENGTH = 100;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_PHONE_LENGTH = 20;
export const MIN_PHONE_DIGITS = 10;
export const MAX_PHONE_DIGITS = 15;

/** Name of the hidden bot-trap field. A person never sees it; a script that fills every field does. */
export const HONEYPOT_FIELD = "website";

/**
 * Fixed-window rate limits, kept in the database (there is no Redis). They are deliberately generous for a real
 * family and tight for a script:
 *  - per network address: 10 form posts an hour (typing mistakes count, so a family can retry),
 *  - per phone number: 3 stored enquiries a day (stops one number being flooded, and double submits),
 *  - per institute: 200 form posts an hour (a ceiling if the address cannot be told, or is faked).
 */
export type RateLimitRule = { limit: number; windowSeconds: number };

export const ENQUIRY_RATE_LIMITS = {
  address: { limit: 10, windowSeconds: 60 * 60 },
  phone: { limit: 3, windowSeconds: 24 * 60 * 60 },
  institute: { limit: 200, windowSeconds: 60 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Counter rows older than this are certainly expired (the longest window is one day) and are deleted. */
export const COUNTER_RETENTION_SECONDS = 2 * 24 * 60 * 60;

/** Staff list page size. */
export const ENQUIRY_PAGE_SIZE = 25;

/** Staff application list page size (Phase 11). */
export const APPLICATION_PAGE_SIZE = 25;
