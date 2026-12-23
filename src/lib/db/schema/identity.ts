import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";

/**
 * Identity tables (README §33.2, ADR-0004).
 *
 * `users` is GLOBAL: a person has one login no matter how many institutes they belong to. Which
 * tenant(s) a user may act in is decided by `tenant_memberships`, added in Phase 06. These tables
 * therefore have no `tenant_id`. Until Phase 06 a signed-in user has NO tenant authority, and no
 * page or endpoint may treat "signed in" as "allowed to see this tenant's data".
 *
 * Table shapes follow the Better Auth core schema (user, session, account, verification, rateLimit)
 * so the Drizzle adapter works unchanged; names and column style follow ADR-0002.
 */

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const users = pgTable(
  "users",
  {
    id: idColumn(),
    name: text("name").notNull(),
    /** Stored normalised (lowercase, trimmed). A CHECK and a unique index enforce it. */
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Phase 56: an authenticator app is set up and verified (Better Auth two-factor plugin keeps it). */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("users_email_key").on(t.email),
    check(
      "users_email_normalised",
      sql`${t.email} = lower(btrim(${t.email})) AND ${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+$'`,
    ),
    check("users_name_not_blank", sql`btrim(${t.name}) <> ''`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: idColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Random opaque value that is also the cookie payload. Unique. */
    token: text("token").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("sessions_token_key").on(t.token),
    index("sessions_user_id_idx").on(t.userId),
    index("sessions_expires_at_idx").on(t.expiresAt),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    id: idColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Provider-side id. For the "credential" provider this is the user id. */
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    /** scrypt hash string for the credential provider. Never logged, never returned. */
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
    uniqueIndex("accounts_provider_account_key").on(t.providerId, t.accountId),
    index("accounts_user_id_idx").on(t.userId),
  ],
);

/** Single-use, expiring tokens (password reset). Rows are deleted when used. */
export const verifications = pgTable(
  "verifications",
  {
    id: idColumn(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    index("verifications_identifier_idx").on(t.identifier),
    index("verifications_expires_at_idx").on(t.expiresAt),
  ],
);

/** Sign-in / reset throttling shared by every app process (database storage, no Redis needed). */
export const rateLimits = pgTable(
  "rate_limits",
  {
    id: idColumn(),
    key: text("key").notNull(),
    count: bigint("count", { mode: "number" }).notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [uniqueIndex("rate_limits_key_key").on(t.key)],
);

/**
 * Phase 56 (ADR-0084): the authenticator secret and hashed-or-encrypted backup codes of one user, kept by the Better
 * Auth two-factor plugin. One row per user; deleted when two-factor is turned off.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: idColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamptz("locked_until"),
  },
  (t) => [
    uniqueIndex("two_factors_user_key").on(t.userId),
    index("two_factors_secret_idx").on(t.secret),
  ],
);
