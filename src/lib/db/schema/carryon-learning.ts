import { sql } from "drizzle-orm";
import {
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
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Transcripts and learning drafts (Phase 36, ADR-0043, README §23.7, §24.6, §28). A transcript comes from the video's
 * YouTube captions or from a caption file the teacher uploads; the teacher approves it. Chapters, notes and quizzes are
 * generated from an approved transcript, every item citing transcript segments, and approved by the teacher. Nothing
 * here is visible to students or guardians: CarryON screens are owner-only, and a draft reaches the learning library
 * only through an explicit link that creates an unpublished library item.
 */
export const CARRYON_TRANSCRIPT_SOURCES = [
  "youtube_captions",
  "uploaded",
] as const;
export type CarryonTranscriptSource =
  (typeof CARRYON_TRANSCRIPT_SOURCES)[number];
export const CARRYON_TRANSCRIPT_STATES = [
  "waiting",
  "ready",
  "failed",
  "discarded",
] as const;
export type CarryonTranscriptState = (typeof CARRYON_TRANSCRIPT_STATES)[number];
export const CARRYON_LEARNING_KINDS = ["chapters", "notes", "quiz"] as const;
export type CarryonLearningKind = (typeof CARRYON_LEARNING_KINDS)[number];
export const CARRYON_LEARNING_STATES = [
  "needs_review",
  "approved",
  "rejected",
] as const;
export type CarryonLearningState = (typeof CARRYON_LEARNING_STATES)[number];

/** One transcript line: start and end in milliseconds, and the text. */
export type TranscriptSegment = { s: number; e: number; t: string };

export const carryonTranscripts = pgTable(
  "carryon_transcripts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    source: text("source").$type<CarryonTranscriptSource>().notNull(),
    state: text("state").$type<CarryonTranscriptState>().notNull(),
    /** The YouTube video or broadcast the captions belong to. */
    youtubeVideoId: text("youtube_video_id"),
    youtubeCaptionId: text("youtube_caption_id"),
    trackKind: text("track_kind"),
    language: text("language"),
    segments: jsonb("segments").$type<TranscriptSegment[]>(),
    segmentCount: integer("segment_count").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamptz("next_attempt_at"),
    errorCode: text("error_code"),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamptz("approved_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_transcripts_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_transcripts_one_active_idx")
      .on(t.tenantId, t.projectId)
      .where(sql`${t.state} IN ('waiting', 'ready')`),
    index("carryon_transcripts_waiting_idx")
      .on(t.nextAttemptAt)
      .where(sql`${t.state} = 'waiting'`),
    foreignKey({
      name: "carryon_transcripts_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_transcripts_values_valid",
      sql`${t.source} IN ('youtube_captions', 'uploaded')
        AND ${t.state} IN ('waiting', 'ready', 'failed', 'discarded')
        AND (${t.youtubeVideoId} IS NULL OR ${t.youtubeVideoId} ~ '^[A-Za-z0-9_-]{11}$')
        AND (${t.youtubeCaptionId} IS NULL OR char_length(${t.youtubeCaptionId}) BETWEEN 1 AND 200)
        AND (${t.trackKind} IS NULL OR ${t.trackKind} ~ '^[a-z_]{1,20}$')
        AND (${t.language} IS NULL OR ${t.language} ~ '^[A-Za-z-]{1,20}$')
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND ${t.segmentCount} BETWEEN 0 AND 20000
        AND ${t.attempts} BETWEEN 0 AND 100
        AND (${t.source} <> 'youtube_captions' OR ${t.youtubeVideoId} IS NOT NULL)
        AND (${t.state} <> 'ready' OR ${t.segments} IS NOT NULL)
        AND (${t.segments} IS NULL OR ${t.state} IN ('ready', 'discarded'))
        AND (${t.state} <> 'waiting' OR ${t.nextAttemptAt} IS NOT NULL)
        AND (${t.approvedAt} IS NULL OR (${t.state} IN ('ready', 'discarded') AND ${t.approvedByUserId} IS NOT NULL))`,
    ),
  ],
);

export const carryonLearningDrafts = pgTable(
  "carryon_learning_drafts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    transcriptId: uuid("transcript_id").notNull(),
    kind: text("kind").$type<CarryonLearningKind>().notNull(),
    version: integer("version").notNull(),
    state: text("state")
      .$type<CarryonLearningState>()
      .notNull()
      .default("needs_review"),
    /** Validated JSON; every claim carries segment numbers of the transcript (ADR-0043). */
    content: jsonb("content").notNull(),
    /** Claims the AI wrote without a valid source, removed before storing. */
    droppedClaims: integer("dropped_claims").notNull().default(0),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    /** The learning library item made from it (an ERP id, kept as a plain value: CarryON cannot name ERP tables). */
    libraryItemId: uuid("library_item_id"),
    linkedByUserId: uuid("linked_by_user_id").references(() => users.id),
    linkedAt: timestamptz("linked_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_learning_drafts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_learning_drafts_version_key").on(
      t.tenantId,
      t.projectId,
      t.kind,
      t.version,
    ),
    foreignKey({
      name: "carryon_learning_drafts_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    foreignKey({
      name: "carryon_learning_drafts_transcript_fk",
      columns: [t.tenantId, t.transcriptId],
      foreignColumns: [carryonTranscripts.tenantId, carryonTranscripts.id],
    }),
    check(
      "carryon_learning_drafts_values_valid",
      sql`${t.kind} IN ('chapters', 'notes', 'quiz')
        AND ${t.state} IN ('needs_review', 'approved', 'rejected')
        AND ${t.version} >= 1
        AND ${t.droppedClaims} >= 0
        AND (${t.state} = 'needs_review') = (${t.decidedAt} IS NULL)
        AND (${t.decidedAt} IS NULL OR ${t.decidedByUserId} IS NOT NULL)
        AND (${t.libraryItemId} IS NULL OR (${t.state} = 'approved' AND ${t.kind} <> 'chapters' AND ${t.linkedAt} IS NOT NULL AND ${t.linkedByUserId} IS NOT NULL))`,
    ),
  ],
);
