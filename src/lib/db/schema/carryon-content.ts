import { sql } from "drizzle-orm";
import {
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
import { aiUsageLogs, carryonWorkspaces } from "./carryon";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * CarryON content projects and their metadata drafts (Phase 31, ADR-0038, README §22.1-22.4). A project is one video,
 * Short or live class being prepared. Its title, description and tags are kept as numbered versions that never
 * change; a project is approved at exactly one version. Nothing here publishes anything.
 */

export const CARRYON_CONTENT_TYPES = ["long_form", "short", "live"] as const;
export type CarryonContentType = (typeof CARRYON_CONTENT_TYPES)[number];
/** README §22.4's first four states. Uploading, processing, scheduled and published live on the upload and live rows. */
export const CARRYON_PROJECT_STATUSES = [
  "draft",
  "ai_generated",
  "needs_review",
  "approved",
] as const;
export type CarryonProjectStatus = (typeof CARRYON_PROJECT_STATUSES)[number];
export const CARRYON_DRAFT_SOURCES = ["ai", "edit"] as const;
export type CarryonDraftSource = (typeof CARRYON_DRAFT_SOURCES)[number];

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const carryonContentProjects = pgTable(
  "carryon_content_projects",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    contentType: text("content_type").$type<CarryonContentType>().notNull(),
    topic: text("topic").notNull(),
    classLabel: text("class_label"),
    subject: text("subject"),
    chapter: text("chapter"),
    language: text("language").notNull().default("en"),
    /** Extra context the creator typed for the AI (public lesson facts only). */
    notes: text("notes"),
    status: text("status")
      .$type<CarryonProjectStatus>()
      .notNull()
      .default("draft"),
    currentVersion: integer("current_version").notNull().default(0),
    approvedVersion: integer("approved_version"),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamptz("approved_at"),
    /** Thumbnail design brief (Phase 33): text only, written by the AI or a person. */
    thumbnailBrief: text("thumbnail_brief"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_content_projects_tenant_id_id_key").on(t.tenantId, t.id),
    index("carryon_content_projects_list_idx").on(t.tenantId, t.createdAt),
    foreignKey({
      name: "carryon_content_projects_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "carryon_content_projects_type_valid",
      sql`${t.contentType} IN ('long_form', 'short', 'live')`,
    ),
    check(
      "carryon_content_projects_status_valid",
      sql`${t.status} IN ('draft', 'ai_generated', 'needs_review', 'approved')`,
    ),
    check(
      "carryon_content_projects_text_valid",
      sql`char_length(btrim(${t.topic})) BETWEEN 1 AND 200
        AND (${t.classLabel} IS NULL OR char_length(${t.classLabel}) BETWEEN 1 AND 60)
        AND (${t.subject} IS NULL OR char_length(${t.subject}) BETWEEN 1 AND 80)
        AND (${t.chapter} IS NULL OR char_length(${t.chapter}) BETWEEN 1 AND 200)
        AND (${t.notes} IS NULL OR char_length(${t.notes}) BETWEEN 1 AND 2000)
        AND (${t.thumbnailBrief} IS NULL OR char_length(${t.thumbnailBrief}) BETWEEN 1 AND 2000)
        AND ${t.language} IN ('en', 'hi')`,
    ),
    check(
      "carryon_content_projects_versions_valid",
      sql`${t.currentVersion} >= 0 AND (${t.status} = 'draft') = (${t.currentVersion} = 0)`,
    ),
    check(
      "carryon_content_projects_approval_valid",
      sql`(${t.status} = 'approved') = (${t.approvedVersion} IS NOT NULL AND ${t.approvedByUserId} IS NOT NULL AND ${t.approvedAt} IS NOT NULL)
        AND (${t.approvedVersion} IS NULL OR ${t.approvedVersion} = ${t.currentVersion})`,
    ),
  ],
);

/**
 * One version of a project's metadata. Never updated or deleted (trigger): an edit is a new version. The description
 * already contains the branding block of the owning institute (appended on the server, never by the AI).
 */
export const carryonMetadataDrafts = pgTable(
  "carryon_metadata_drafts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    version: integer("version").notNull(),
    source: text("source").$type<CarryonDraftSource>().notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    hashtags: text("hashtags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    playlistSuggestions: text("playlist_suggestions")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("carryon_metadata_drafts_version_key").on(
      t.tenantId,
      t.projectId,
      t.version,
    ),
    foreignKey({
      name: "carryon_metadata_drafts_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_metadata_drafts_source_valid",
      sql`${t.source} IN ('ai', 'edit') AND (${t.source} = 'ai') = (${t.usageId} IS NOT NULL)`,
    ),
    // YouTube's limits (videos resource, checked 2026-12-16): title 100 characters, description 5000 characters,
    // neither may contain < or >.
    check(
      "carryon_metadata_drafts_text_valid",
      sql`${t.version} >= 1
        AND char_length(btrim(${t.title})) BETWEEN 1 AND 100
        AND char_length(${t.description}) BETWEEN 1 AND 5000
        AND ${t.title} !~ '[<>]' AND ${t.description} !~ '[<>]'`,
    ),
    check(
      "carryon_metadata_drafts_lists_valid",
      sql`cardinality(${t.tags}) <= 60 AND cardinality(${t.hashtags}) <= 15 AND cardinality(${t.playlistSuggestions}) <= 5`,
    ),
  ],
);
