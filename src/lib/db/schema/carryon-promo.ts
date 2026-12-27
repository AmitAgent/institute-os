import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { aiUsageLogs, carryonWorkspaces } from "./carryon";
import { carryonContentProjects } from "./carryon-content";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * Promo Shorts (Phase 92, ADR-0101): the schedule, each Short, and its versions. A version is a storyboard plus the
 * one render made from it, so the owner always approves the exact words and the exact video they saw. Source ids
 * (photos, toppers, openings, fees) are kept as plain ids inside `sources`: CarryON has no key into ERP tables.
 */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const PROMO_LANGUAGES = ["hi", "en", "hinglish"] as const;
export type PromoLanguage = (typeof PROMO_LANGUAGES)[number];
export const PROMO_FREQUENCIES = ["daily", "weekly"] as const;
export type PromoFrequency = (typeof PROMO_FREQUENCIES)[number];

export const carryonPromoSettings = pgTable(
  "carryon_promo_settings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    frequency: text("frequency").$type<PromoFrequency>().notNull(),
    /** 1 = Monday ... 7 = Sunday; used when weekly. */
    weekday: integer("weekday").notNull(),
    /** "HH:MM" in the institute's time zone. */
    time: text("time").notNull(),
    language: text("language").$type<PromoLanguage>().notNull(),
    /** The owner the scheduler acts for. Their access is loaded again at every run. */
    actingUserId: uuid("acting_user_id")
      .notNull()
      .references(() => users.id),
    /** A slot before this moment is not made. */
    activeFrom: timestamptz("active_from").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_promo_settings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_promo_settings_tenant_key").on(t.tenantId),
    foreignKey({
      name: "carryon_promo_settings_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "carryon_promo_settings_values_valid",
      sql`${t.frequency} IN ('daily', 'weekly') AND ${t.weekday} BETWEEN 1 AND 7
        AND ${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND ${t.language} IN ('hi', 'en', 'hinglish')`,
    ),
  ],
);

/** writing: the AI has not finished; draft: waiting for the owner; approved; discarded; failed: nothing was written. */
export const PROMO_STATES = [
  "writing",
  "draft",
  "approved",
  "discarded",
  "failed",
] as const;
export type PromoState = (typeof PROMO_STATES)[number];

export const carryonPromoShorts = pgTable(
  "carryon_promo_shorts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    /** The scheduled date in the institute's time zone; null when the owner asked for one. */
    slotDate: date("slot_date", { mode: "string" }),
    language: text("language").$type<PromoLanguage>().notNull(),
    state: text("state").$type<PromoState>().notNull().default("writing"),
    currentVersion: integer("current_version").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    /** While writing: when the scheduler may (next) take it. A crashed attempt is taken again after this. */
    nextAttemptAt: timestamptz("next_attempt_at").notNull().defaultNow(),
    errorCode: text("error_code"),
    approvedVersion: integer("approved_version"),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamptz("approved_at"),
    /** The approved title and description as a content project, which uploads hang off. */
    projectId: uuid("project_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_promo_shorts_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_promo_shorts_one_per_slot_idx")
      .on(t.tenantId, t.slotDate)
      .where(sql`${t.slotDate} IS NOT NULL`),
    index("carryon_promo_shorts_writing_idx")
      .on(t.nextAttemptAt)
      .where(sql`${t.state} = 'writing'`),
    index("carryon_promo_shorts_list_idx").on(t.tenantId, t.createdAt),
    foreignKey({
      name: "carryon_promo_shorts_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    foreignKey({
      name: "carryon_promo_shorts_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_promo_shorts_values_valid",
      sql`${t.state} IN ('writing', 'draft', 'approved', 'discarded', 'failed')
        AND ${t.language} IN ('hi', 'en', 'hinglish')
        AND ${t.currentVersion} >= 0 AND ${t.attempts} BETWEEN 0 AND 10
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.state} NOT IN ('draft', 'approved') OR ${t.currentVersion} >= 1)`,
    ),
    check(
      "carryon_promo_shorts_approval_valid",
      sql`(${t.state} = 'approved') = (${t.approvedVersion} IS NOT NULL AND ${t.approvedByUserId} IS NOT NULL
          AND ${t.approvedAt} IS NOT NULL)
        AND (${t.state} <> 'approved' OR (${t.approvedVersion} = ${t.currentVersion} AND ${t.projectId} IS NOT NULL))`,
    ),
  ],
);

export type PromoScene = {
  kind: "photo" | "topper" | "closing";
  heading: string;
  caption: string;
  photoId: string | null;
  durationMs: number;
};
/** Everything the video rests on. All of it must still be allowed when it is rendered, approved, sent or saved. */
export type PromoSourceIds = {
  photos: string[];
  toppers: string[];
  openings: string[];
  fees: string[];
};
export type PromoRenderState =
  "queued" | "claimed" | "succeeded" | "failed" | "cancelled";

export const carryonPromoVersions = pgTable(
  "carryon_promo_versions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    shortId: uuid("short_id").notNull(),
    version: integer("version").notNull(),
    writtenBy: text("written_by").$type<"ai" | "edit">().notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    hashtags: text("hashtags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    scenes: jsonb("scenes").$type<PromoScene[]>().notNull(),
    sources: jsonb("sources").$type<PromoSourceIds>().notNull(),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),

    renderState: text("render_state")
      .$type<PromoRenderState>()
      .notNull()
      .default("queued"),
    renderAttempts: integer("render_attempts").notNull().default(0),
    /** SHA-256 of the lease the worker got; every report must carry the lease itself (ADR-0044). */
    leaseHash: text("lease_hash"),
    leaseExpiresAt: timestamptz("lease_expires_at"),
    outputKey: text("output_key").notNull(),
    outputBytes: bigint("output_bytes", { mode: "number" }),
    durationMs: integer("duration_ms"),
    burnedIn: boolean("burned_in"),
    renderError: text("render_error"),
    renderedAt: timestamptz("rendered_at"),
    /** The file was deleted: the version was replaced or the Short discarded. */
    outputDeletedAt: timestamptz("output_deleted_at"),
  },
  (t) => [
    unique("carryon_promo_versions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_promo_versions_version_key").on(
      t.tenantId,
      t.shortId,
      t.version,
    ),
    unique("carryon_promo_versions_output_key_key").on(t.outputKey),
    index("carryon_promo_versions_queue_idx")
      .on(t.createdAt)
      .where(sql`${t.renderState} IN ('queued', 'claimed')`),
    foreignKey({
      name: "carryon_promo_versions_short_fk",
      columns: [t.tenantId, t.shortId],
      foreignColumns: [carryonPromoShorts.tenantId, carryonPromoShorts.id],
    }),
    check(
      "carryon_promo_versions_text_valid",
      sql`${t.version} >= 1 AND ${t.writtenBy} IN ('ai', 'edit')
        AND (${t.writtenBy} = 'ai') = (${t.usageId} IS NOT NULL)
        AND char_length(btrim(${t.title})) BETWEEN 1 AND 100 AND ${t.title} !~ '[<>]'
        AND char_length(${t.description}) BETWEEN 1 AND 5000 AND ${t.description} !~ '[<>]'
        AND cardinality(${t.hashtags}) <= 15
        AND jsonb_typeof(${t.scenes}) = 'array' AND jsonb_array_length(${t.scenes}) BETWEEN 2 AND 8
        AND jsonb_typeof(${t.sources}) = 'object'`,
    ),
    check(
      "carryon_promo_versions_render_valid",
      sql`${t.renderState} IN ('queued', 'claimed', 'succeeded', 'failed', 'cancelled')
        AND ${t.renderAttempts} BETWEEN 0 AND 10
        AND (${t.renderState} = 'claimed') = (${t.leaseHash} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL)
        AND ${t.outputKey} LIKE 'tenants/' || ${t.tenantId}::text || '/%' AND ${t.outputKey} !~ '\\.\\.'
        AND (${t.renderError} IS NULL OR ${t.renderError} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.renderState} <> 'succeeded' OR (${t.outputBytes} > 0 AND ${t.durationMs} BETWEEN 13500 AND 31500
          AND ${t.burnedIn} AND ${t.renderedAt} IS NOT NULL))`,
    ),
  ],
);
