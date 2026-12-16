import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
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
import { aiUsageLogs } from "./carryon";
import { carryonContentProjects } from "./carryon-content";
import { carryonTranscripts } from "./carryon-learning";
import { carryonUploads } from "./carryon-publishing";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Shorts from lectures (Phase 37, ADR-0044, README §25). Candidates come only from an approved transcript; the teacher
 * selects them; the lecture recording sits in private storage; the separate render worker cuts, crops to 9:16 and
 * captions a clip into private storage; the teacher previews and approves it; only then is it uploaded, through the
 * Phase 32 upload record, as the video of its own Short project with approved metadata.
 */
export const CARRYON_CANDIDATE_STATES = [
  "suggested",
  "selected",
  "dismissed",
] as const;
export type CarryonCandidateState = (typeof CARRYON_CANDIDATE_STATES)[number];
export const CARRYON_RECORDING_STATES = [
  "uploading",
  "ready",
  "failed",
] as const;
export type CarryonRecordingState = (typeof CARRYON_RECORDING_STATES)[number];
export const CARRYON_RENDER_STATES = [
  "queued",
  "claimed",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type CarryonRenderState = (typeof CARRYON_RENDER_STATES)[number];
export const CARRYON_RENDER_REVIEWS = ["approved", "rejected"] as const;
export type CarryonRenderReview = (typeof CARRYON_RENDER_REVIEWS)[number];

/** Shorts may be up to three minutes (YouTube Help, read 2026-12-16); CarryON keeps clips between 5 s and 180 s. */
export const SHORT_MIN_MS = 5_000;
export const SHORT_MAX_MS = 180_000;

export const carryonShortCandidates = pgTable(
  "carryon_short_candidates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    transcriptId: uuid("transcript_id").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    title: text("title").notNull(),
    reason: text("reason"),
    sources: jsonb("sources").$type<number[]>().notNull(),
    state: text("state")
      .$type<CarryonCandidateState>()
      .notNull()
      .default("suggested"),
    /** The Short's own content project (type short), made when the teacher selects the candidate. */
    shortProjectId: uuid("short_project_id"),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_short_candidates_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_short_candidates_short_project_idx")
      .on(t.shortProjectId)
      .where(sql`${t.shortProjectId} IS NOT NULL`),
    index("carryon_short_candidates_project_idx").on(t.tenantId, t.projectId),
    foreignKey({
      name: "carryon_short_candidates_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    foreignKey({
      name: "carryon_short_candidates_short_project_fk",
      columns: [t.tenantId, t.shortProjectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    foreignKey({
      name: "carryon_short_candidates_transcript_fk",
      columns: [t.tenantId, t.transcriptId],
      foreignColumns: [carryonTranscripts.tenantId, carryonTranscripts.id],
    }),
    check(
      "carryon_short_candidates_values_valid",
      sql`${t.state} IN ('suggested', 'selected', 'dismissed')
        AND ${t.startMs} >= 0
        AND ${t.endMs} - ${t.startMs} BETWEEN 5000 AND 180000
        AND char_length(${t.title}) BETWEEN 1 AND 100
        AND (${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 300)
        AND jsonb_typeof(${t.sources}) = 'array'
        AND (${t.state} = 'suggested') = (${t.decidedAt} IS NULL)
        AND (${t.shortProjectId} IS NULL OR ${t.state} = 'selected')`,
    ),
  ],
);

export const carryonRecordings = pgTable(
  "carryon_recordings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    state: text("state")
      .$type<CarryonRecordingState>()
      .notNull()
      .default("uploading"),
    /** Private, tenant-prefixed storage key chosen by the app. */
    storageKey: text("storage_key").notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_recordings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_recordings_storage_key_key").on(t.storageKey),
    uniqueIndex("carryon_recordings_one_active_idx")
      .on(t.tenantId, t.projectId)
      .where(sql`${t.state} IN ('uploading', 'ready')`),
    foreignKey({
      name: "carryon_recordings_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_recordings_values_valid",
      sql`${t.state} IN ('uploading', 'ready', 'failed')
        AND ${t.storageKey} LIKE 'tenants/' || ${t.tenantId}::text || '/%' AND ${t.storageKey} !~ '\\.\\.'
        AND char_length(${t.fileName}) BETWEEN 1 AND 200
        AND ${t.sizeBytes} BETWEEN 1 AND 4294967296
        AND ${t.contentType} ~ '^video/[a-z0-9.+-]{1,60}$'`,
    ),
  ],
);

export const carryonRenderJobs = pgTable(
  "carryon_render_jobs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    candidateId: uuid("candidate_id").notNull(),
    recordingId: uuid("recording_id").notNull(),
    state: text("state")
      .$type<CarryonRenderState>()
      .notNull()
      .default("queued"),
    attempts: integer("attempts").notNull().default(0),
    /** SHA-256 of the lease token the worker got with its claim; every report must carry the token. */
    leaseHash: text("lease_hash"),
    leaseExpiresAt: timestamptz("lease_expires_at"),
    /** The caption lines (SRT) and branding text the worker burns in, fixed when the job is made. */
    captions: text("captions").notNull(),
    brandText: text("brand_text"),
    outputKey: text("output_key").notNull(),
    outputBytes: bigint("output_bytes", { mode: "number" }),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    /** Whether captions and branding were burned in (the worker's ffmpeg needs libass for that). */
    burnedIn: boolean("burned_in"),
    errorCode: text("error_code"),
    review: text("review").$type<CarryonRenderReview>(),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    uploadId: uuid("upload_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_render_jobs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_render_jobs_output_key_key").on(t.outputKey),
    // Idempotent: one live render per candidate (queued, running, or done and not rejected).
    uniqueIndex("carryon_render_jobs_one_live_idx")
      .on(t.tenantId, t.candidateId)
      .where(
        sql`${t.state} IN ('queued', 'claimed') OR (${t.state} = 'succeeded' AND ${t.review} IS DISTINCT FROM 'rejected')`,
      ),
    index("carryon_render_jobs_queue_idx")
      .on(t.createdAt)
      .where(sql`${t.state} IN ('queued', 'claimed')`),
    foreignKey({
      name: "carryon_render_jobs_candidate_fk",
      columns: [t.tenantId, t.candidateId],
      foreignColumns: [
        carryonShortCandidates.tenantId,
        carryonShortCandidates.id,
      ],
    }),
    foreignKey({
      name: "carryon_render_jobs_recording_fk",
      columns: [t.tenantId, t.recordingId],
      foreignColumns: [carryonRecordings.tenantId, carryonRecordings.id],
    }),
    foreignKey({
      name: "carryon_render_jobs_upload_fk",
      columns: [t.tenantId, t.uploadId],
      foreignColumns: [carryonUploads.tenantId, carryonUploads.id],
    }),
    check(
      "carryon_render_jobs_values_valid",
      sql`${t.state} IN ('queued', 'claimed', 'succeeded', 'failed', 'cancelled')
        AND ${t.attempts} BETWEEN 0 AND 10
        AND ${t.outputKey} LIKE 'tenants/' || ${t.tenantId}::text || '/%' AND ${t.outputKey} !~ '\\.\\.'
        AND char_length(${t.captions}) <= 200000
        AND (${t.brandText} IS NULL OR char_length(${t.brandText}) BETWEEN 1 AND 80)
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.state} = 'claimed') = (${t.leaseHash} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL)
        AND (${t.state} <> 'succeeded' OR (${t.outputBytes} > 0 AND ${t.width} > 0 AND ${t.height} > 0 AND ${t.durationMs} > 0 AND ${t.burnedIn} IS NOT NULL))
        AND (${t.review} IS NULL OR (${t.state} = 'succeeded' AND ${t.reviewedAt} IS NOT NULL AND ${t.reviewedByUserId} IS NOT NULL))
        AND (${t.uploadId} IS NULL OR ${t.review} = 'approved')`,
    ),
  ],
);
