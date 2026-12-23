import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Unusual-activity alerts (Phase 56, ADR-0084).
 *
 * `sign_in_events` is global like `users`: one row per sign-in, failed attempt or two-factor switch-off, written by
 * the auth hooks. It keeps no password, no full IP address (only the /24 or /48 network) and only a hash of the
 * browser's user agent and of the email typed. Rows older than 90 days are deleted by the cron job.
 */
export const SIGN_IN_OUTCOMES = [
  "success",
  "failure",
  "two_factor_off",
] as const;
export type SignInOutcome = (typeof SIGN_IN_OUTCOMES)[number];

export const signInEvents = pgTable(
  "sign_in_events",
  {
    id: idColumn(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    emailHash: text("email_hash"),
    outcome: text("outcome").$type<SignInOutcome>().notNull(),
    network: text("network"),
    deviceKey: text("device_key"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("sign_in_events_user_idx").on(t.userId, t.createdAt),
    index("sign_in_events_created_idx").on(t.createdAt),
    check(
      "sign_in_events_valid",
      sql`${t.outcome} IN (${list(SIGN_IN_OUTCOMES)})
        AND (${t.userId} IS NOT NULL OR ${t.emailHash} IS NOT NULL)
        AND (${t.emailHash} IS NULL OR ${t.emailHash} ~ '^[0-9a-f]{64}$')
        AND (${t.deviceKey} IS NULL OR ${t.deviceKey} ~ '^[0-9a-f]{64}$')
        AND (${t.network} IS NULL OR char_length(${t.network}) <= 64)`,
    ),
  ],
);

export const SECURITY_ALERT_KINDS = [
  "bulk_export",
  "failed_sign_ins",
  "new_device_at_night",
  "two_factor_off",
] as const;
export type SecurityAlertKind = (typeof SECURITY_ALERT_KINDS)[number];

/** One alert for the owner; only acknowledging changes it, nothing deletes it. */
export const securityAlerts = pgTable(
  "security_alerts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    kind: text("kind").$type<SecurityAlertKind>().notNull(),
    /** Whose account or action it is about. */
    subjectUserId: uuid("subject_user_id").references(() => users.id),
    details: jsonb("details")
      .$type<Record<string, string | number>>()
      .notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    occurredAt: timestamptz("occurred_at").notNull(),
    acknowledgedAt: timestamptz("acknowledged_at"),
    acknowledgedByUserId: uuid("acknowledged_by_user_id").references(
      () => users.id,
    ),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("security_alerts_dedupe_key").on(t.tenantId, t.dedupeKey),
    index("security_alerts_open_idx").on(t.tenantId, t.acknowledgedAt),
    check(
      "security_alerts_valid",
      sql`${t.kind} IN (${list(SECURITY_ALERT_KINDS)})
        AND char_length(${t.dedupeKey}) BETWEEN 1 AND 200
        AND ((${t.acknowledgedAt} IS NULL) = (${t.acknowledgedByUserId} IS NULL))`,
    ),
  ],
);
