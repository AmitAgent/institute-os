import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * AI CarryON (Phase 29, ADR-0036, README §21, §26.8, §32.8). A separate subsystem: these tables reference only
 * tenants and users, never an ERP table, and the code in src/modules/ai-carryon may read only these tables (the
 * boundary check in tests/unit/carryon-boundary.test.ts enforces it).
 */

/** What a workspace is for. Left open on purpose (Phase 29 blocker: creators without an ERP); only one kind today. */
export const CARRYON_WORKSPACE_KINDS = ["institute"] as const;
export type CarryonWorkspaceKind = (typeof CARRYON_WORKSPACE_KINDS)[number];
export const CARRYON_WORKSPACE_STATUSES = ["active", "paused"] as const;
export type CarryonWorkspaceStatus =
  (typeof CARRYON_WORKSPACE_STATUSES)[number];
export const CARRYON_LANGUAGES = ["en", "hi"] as const;
export type CarryonLanguage = (typeof CARRYON_LANGUAGES)[number];
/** Never "public": nothing in CarryON publishes on its own (README §22.4). */
export const CARRYON_VISIBILITIES = ["private", "unlisted"] as const;
export type CarryonVisibility = (typeof CARRYON_VISIBILITIES)[number];

/**
 * One CarryON workspace per institute and kind. Paused stops every AI call. Never deleted (usage and, later, publishing
 * history hang off it).
 */
export const carryonWorkspaces = pgTable(
  "carryon_workspaces",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    kind: text("kind")
      .$type<CarryonWorkspaceKind>()
      .notNull()
      .default("institute"),
    name: text("name").notNull(),
    status: text("status")
      .$type<CarryonWorkspaceStatus>()
      .notNull()
      .default("active"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_workspaces_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_workspaces_tenant_kind_key").on(t.tenantId, t.kind),
    check("carryon_workspaces_kind_valid", sql`${t.kind} IN ('institute')`),
    check(
      "carryon_workspaces_name_valid",
      sql`char_length(btrim(${t.name})) BETWEEN 1 AND 120`,
    ),
    check(
      "carryon_workspaces_status_valid",
      sql`${t.status} IN ('active', 'paused')`,
    ),
  ],
);

/** Channel settings: which content types the workspace uses, the default visibility and topics (README §21, §21.3). */
export const carryonChannelSettings = pgTable(
  "carryon_channel_settings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    shortsEnabled: boolean("shorts_enabled").notNull().default(true),
    longFormEnabled: boolean("long_form_enabled").notNull().default(true),
    liveEnabled: boolean("live_enabled").notNull().default(true),
    defaultVisibility: text("default_visibility")
      .$type<CarryonVisibility>()
      .notNull()
      .default("private"),
    /** Always true: a person reviews everything before it goes anywhere. A column so the rule is visible and checked. */
    reviewRequired: boolean("review_required").notNull().default(true),
    topics: text("topics"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_channel_settings_workspace_key").on(
      t.tenantId,
      t.workspaceId,
    ),
    foreignKey({
      name: "carryon_channel_settings_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "carryon_channel_settings_visibility_valid",
      sql`${t.defaultVisibility} IN ('private', 'unlisted')`,
    ),
    check(
      "carryon_channel_settings_review_required",
      sql`${t.reviewRequired} = true`,
    ),
    check(
      "carryon_channel_settings_topics_valid",
      sql`${t.topics} IS NULL OR char_length(${t.topics}) BETWEEN 1 AND 2000`,
    ),
  ],
);

/**
 * The institute's branding profile (README §22.3): configured once, appended by later phases to generated text. Only
 * public facts belong here. The logo arrives with the thumbnail phase.
 */
export const carryonBrandingProfiles = pgTable(
  "carryon_branding_profiles",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    displayName: text("display_name").notNull(),
    teacherName: text("teacher_name"),
    address: text("address"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    websiteUrl: text("website_url"),
    socialLinks: text("social_links")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    standardDescription: text("standard_description"),
    disclaimer: text("disclaimer"),
    defaultLanguage: text("default_language")
      .$type<CarryonLanguage>()
      .notNull()
      .default("en"),
    defaultHashtags: text("default_hashtags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    playlistPreferences: text("playlist_preferences"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_branding_profiles_workspace_key").on(
      t.tenantId,
      t.workspaceId,
    ),
    foreignKey({
      name: "carryon_branding_profiles_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "carryon_branding_profiles_name_valid",
      sql`char_length(btrim(${t.displayName})) BETWEEN 1 AND 120`,
    ),
    check(
      "carryon_branding_profiles_lengths_valid",
      sql`(${t.teacherName} IS NULL OR char_length(${t.teacherName}) BETWEEN 1 AND 120)
        AND (${t.address} IS NULL OR char_length(${t.address}) BETWEEN 1 AND 500)
        AND (${t.contactPhone} IS NULL OR char_length(${t.contactPhone}) BETWEEN 1 AND 40)
        AND (${t.contactEmail} IS NULL OR char_length(${t.contactEmail}) BETWEEN 3 AND 254)
        AND (${t.websiteUrl} IS NULL OR char_length(${t.websiteUrl}) BETWEEN 1 AND 500)
        AND (${t.standardDescription} IS NULL OR char_length(${t.standardDescription}) BETWEEN 1 AND 3000)
        AND (${t.disclaimer} IS NULL OR char_length(${t.disclaimer}) BETWEEN 1 AND 1000)
        AND (${t.playlistPreferences} IS NULL OR char_length(${t.playlistPreferences}) BETWEEN 1 AND 1000)`,
    ),
    check(
      "carryon_branding_profiles_lists_valid",
      sql`cardinality(${t.socialLinks}) <= 10 AND cardinality(${t.defaultHashtags}) <= 15`,
    ),
    check(
      "carryon_branding_profiles_language_valid",
      sql`${t.defaultLanguage} IN ('en', 'hi')`,
    ),
  ],
);

/**
 * The workspace's AI budget (README §21, §26.8). Money is in micro US dollars (the providers bill in USD): 1 USD =
 * 1,000,000. A monthly limit of 0 allows no AI call at all, which is the default. The month is the institute's
 * calendar month.
 */
export const aiBudgets = pgTable(
  "ai_budgets",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    monthlyLimitMicroUsd: bigint("monthly_limit_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("ai_budgets_workspace_key").on(t.tenantId, t.workspaceId),
    foreignKey({
      name: "ai_budgets_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "ai_budgets_limit_valid",
      sql`${t.monthlyLimitMicroUsd} BETWEEN 0 AND 1000000000`,
    ),
  ],
);

export const AI_USAGE_STATUSES = [
  "reserved",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type AiUsageStatus = (typeof AI_USAGE_STATUSES)[number];

/**
 * One row per AI call or refused call (Phase 29B, ADR-0036). Counts, model and cost only: never the prompt or the
 * answer. A call first RESERVES its worst-case cost (the budget guard), then becomes succeeded or failed with the real
 * cost; a call refused by the budget is BLOCKED and costs nothing. Rows are never deleted, and only a reserved row may
 * change, once.
 */
export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    purpose: text("purpose").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").$type<AiUsageStatus>().notNull(),
    reservedMicroUsd: bigint("reserved_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    errorCode: text("error_code"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
  },
  (t) => [
    index("ai_usage_logs_month_idx").on(t.tenantId, t.workspaceId, t.createdAt),
    foreignKey({
      name: "ai_usage_logs_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "ai_usage_logs_status_valid",
      sql`${t.status} IN ('reserved', 'succeeded', 'failed', 'blocked')`,
    ),
    check(
      "ai_usage_logs_labels_valid",
      sql`${t.purpose} ~ '^[a-z][a-z_]{0,39}$' AND ${t.provider} ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length(${t.model}) BETWEEN 1 AND 100`,
    ),
    check(
      "ai_usage_logs_amounts_valid",
      sql`${t.reservedMicroUsd} >= 0 AND ${t.costMicroUsd} >= 0 AND (${t.inputTokens} IS NULL OR ${t.inputTokens} >= 0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens} >= 0)`,
    ),
    check(
      "ai_usage_logs_error_valid",
      sql`${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
    check(
      "ai_usage_logs_completion_valid",
      sql`(${t.status} = 'reserved') = (${t.completedAt} IS NULL) AND (${t.status} <> 'blocked' OR ${t.costMicroUsd} = 0)`,
    ),
  ],
);
