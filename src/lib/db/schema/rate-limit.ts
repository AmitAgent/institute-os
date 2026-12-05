import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { tenantIdColumn } from "./tenancy";

/**
 * Database-backed counters for rate limiting public endpoints (README §32.6, ADR-0008). There is no Redis
 * (README §32.1, §36.2), so each counter is one row: a fixed window that starts at the first hit and resets
 * once it has passed.
 *
 * `bucket` is built by the caller from a purpose and a HASHED visitor value (a keyed hash of the network
 * address or phone number), never the raw value, so this table holds no personal data. Rows are tenant
 * scoped and are deleted once their window is long over.
 */
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    tenantId: tenantIdColumn(),
    bucket: text("bucket").notNull(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    })
      .notNull()
      .defaultNow(),
    hits: integer("hits").notNull().default(1),
  },
  (t) => [
    primaryKey({
      name: "rate_limit_counters_pkey",
      columns: [t.tenantId, t.bucket],
    }),
    index("rate_limit_counters_window_idx").on(t.windowStartedAt),
    check("rate_limit_counters_hits_positive", sql`${t.hits} >= 1`),
    check(
      "rate_limit_counters_bucket_length",
      sql`char_length(${t.bucket}) BETWEEN 1 AND 200`,
    ),
  ],
);
