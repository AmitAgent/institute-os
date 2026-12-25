import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";

/**
 * The provider's own sign-in and audit log for the super admin site (Phase 80, ADR-0092). Used only in the control
 * database (DATABASE_URL); in an institute's own database these tables stay empty. They are separate from `users`, so no
 * institute account, not even an owner's, can ever become a provider account. Same shapes as identity.ts (Better Auth).
 */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const providerUserId = () =>
  uuid("user_id")
    .notNull()
    .references(() => providerUsers.id, { onDelete: "cascade" });

export const providerUsers = pgTable(
  "provider_users",
  {
    id: idColumn(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_users_email_key").on(t.email),
    check(
      "provider_users_valid",
      sql`${t.email} = lower(btrim(${t.email})) AND ${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+$' AND btrim(${t.name}) <> ''`,
    ),
  ],
);

export const providerSessions = pgTable(
  "provider_sessions",
  {
    id: idColumn(),
    userId: providerUserId(),
    token: text("token").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_sessions_token_key").on(t.token),
    index("provider_sessions_user_id_idx").on(t.userId),
  ],
);

export const providerAccounts = pgTable(
  "provider_accounts",
  {
    id: idColumn(),
    userId: providerUserId(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    /** scrypt hash. Never logged, never returned. */
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamptz("access_token_expires_at"),
    refreshTokenExpiresAt: timestamptz("refresh_token_expires_at"),
    scope: text("scope"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_accounts_provider_account_key").on(
      t.providerId,
      t.accountId,
    ),
    index("provider_accounts_user_id_idx").on(t.userId),
  ],
);

export const providerVerifications = pgTable(
  "provider_verifications",
  {
    id: idColumn(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [index("provider_verifications_identifier_idx").on(t.identifier)],
);

export const providerRateLimits = pgTable(
  "provider_rate_limits",
  {
    id: idColumn(),
    key: text("key").notNull(),
    count: bigint("count", { mode: "number" }).notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("provider_rate_limits_key_key").on(t.key)],
);

export const providerTwoFactors = pgTable(
  "provider_two_factors",
  {
    id: idColumn(),
    userId: providerUserId(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamptz("locked_until"),
  },
  (t) => [uniqueIndex("provider_two_factors_user_key").on(t.userId)],
);

export const PROVIDER_AUDIT_OUTCOMES = ["started", "done", "failed"] as const;
export type ProviderAuditOutcome = (typeof PROVIDER_AUDIT_OUTCOMES)[number];

/**
 * Everything done on the super admin site, sign-ins included. Append-only (triggers). An action writes `started` before
 * it touches an institute's database and `done` or `failed` after, so an attempt is on record even if the server stops
 * in between. No foreign key to the user: the record outlives the account, so it keeps the email address.
 */
export const providerAuditLogs = pgTable(
  "provider_audit_logs",
  {
    id: idColumn(),
    providerUserId: uuid("provider_user_id"),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    outcome: text("outcome").$type<ProviderAuditOutcome>().notNull(),
    /** Joins the `started` line of an action with its result. */
    attemptId: uuid("attempt_id"),
    instituteSlug: text("institute_slug"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("provider_audit_logs_created_idx").on(t.createdAt),
    check(
      "provider_audit_logs_valid",
      sql`${t.outcome} IN ('started', 'done', 'failed')
        AND ${t.action} ~ '^[a-z_.]{1,60}$'
        AND char_length(${t.actor}) BETWEEN 1 AND 320
        AND coalesce(char_length(${t.ipAddress}), 0) <= 100`,
    ),
  ],
);
