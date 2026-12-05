import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { COUNTER_RETENTION_SECONDS, type RateLimitRule } from "./constants";

/**
 * Database-backed fixed-window counters (README §32.6, ADR-0008). One atomic statement either starts a window,
 * counts inside it, or restarts an expired one, so two requests at the same moment can never both read an old
 * count. The window is measured by the database clock.
 *
 * `bucket` must already be a hashed token (see visitor.ts), never a raw address or phone number.
 */
export type RateLimitResult = { allowed: boolean; hits: number };

export async function hitRateLimit(
  db: Database,
  tenantId: string,
  bucket: string,
  rule: RateLimitRule,
): Promise<RateLimitResult> {
  const result = await db.execute(sql`
    INSERT INTO rate_limit_counters AS c (tenant_id, bucket, window_started_at, hits)
    VALUES (${tenantId}, ${bucket}, now(), 1)
    ON CONFLICT (tenant_id, bucket) DO UPDATE SET
      hits = CASE
        WHEN c.window_started_at <= now() - make_interval(secs => ${rule.windowSeconds})
        THEN 1 ELSE c.hits + 1 END,
      window_started_at = CASE
        WHEN c.window_started_at <= now() - make_interval(secs => ${rule.windowSeconds})
        THEN now() ELSE c.window_started_at END
    RETURNING hits
  `);
  const hits = Number((result.rows[0] as { hits: number | string }).hits);
  return { allowed: hits <= rule.limit, hits };
}

/** Deletes counters whose window is long over. Cheap (indexed) and safe to call often. */
export async function purgeStaleCounters(db: Database): Promise<void> {
  await db.execute(sql`
    DELETE FROM rate_limit_counters
    WHERE window_started_at < now() - make_interval(secs => ${COUNTER_RETENTION_SECONDS})
  `);
}
