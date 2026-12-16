import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { carryonContentProjects } from "./carryon-content";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * Publishing to YouTube (Phases 32 onwards, ADR-0039). Every row hangs off a content project of the same institute
 * (composite keys) and only ever carries that project's APPROVED metadata. Videos start private or unlisted.
 */

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const CARRYON_UPLOAD_SOURCES = ["direct", "attached"] as const;
export type CarryonUploadSource = (typeof CARRYON_UPLOAD_SOURCES)[number];
/**
 * uploading: a session exists and bytes are going from the browser to YouTube. processing: YouTube has the whole file.
 * ready: YouTube finished processing. failed: YouTube refused or failed it. cancelled: stopped by a person before the
 * last byte. failed and cancelled never change again.
 */
export const CARRYON_UPLOAD_STATES = [
  "uploading",
  "processing",
  "ready",
  "failed",
  "cancelled",
] as const;
export type CarryonUploadState = (typeof CARRYON_UPLOAD_STATES)[number];

export const carryonUploads = pgTable(
  "carryon_uploads",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    /** The approved metadata version that was sent with the video. */
    metadataVersion: integer("metadata_version").notNull(),
    source: text("source").$type<CarryonUploadSource>().notNull(),
    state: text("state").$type<CarryonUploadState>().notNull(),
    privacy: text("privacy").notNull(),
    /**
     * The resumable session address, encrypted like a token (anyone holding it can send bytes). Kept only while
     * uploading; cleared once YouTube has the file or the upload ends.
     */
    sessionEncrypted: text("session_encrypted"),
    fileName: text("file_name"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    contentType: text("content_type"),
    bytesReceived: bigint("bytes_received", { mode: "number" })
      .notNull()
      .default(0),
    sessionsOpened: integer("sessions_opened").notNull().default(0),
    youtubeVideoId: text("youtube_video_id"),
    youtubeStatus: text("youtube_status"),
    errorCode: text("error_code"),
    lastCheckedAt: timestamptz("last_checked_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    completedAt: timestamptz("completed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_uploads_tenant_id_id_key").on(t.tenantId, t.id),
    // One upload in flight or done per project: a second click, tab or retry cannot start another video.
    uniqueIndex("carryon_uploads_one_active_idx")
      .on(t.tenantId, t.projectId)
      .where(sql`${t.state} NOT IN ('failed', 'cancelled')`),
    uniqueIndex("carryon_uploads_video_idx")
      .on(t.tenantId, t.youtubeVideoId)
      .where(
        sql`${t.youtubeVideoId} IS NOT NULL AND ${t.state} NOT IN ('failed', 'cancelled')`,
      ),
    index("carryon_uploads_processing_idx")
      .on(t.state, t.lastCheckedAt)
      .where(sql`${t.state} = 'processing'`),
    foreignKey({
      name: "carryon_uploads_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_uploads_enums_valid",
      sql`${t.source} IN ('direct', 'attached')
        AND ${t.state} IN ('uploading', 'processing', 'ready', 'failed', 'cancelled')
        AND ${t.privacy} IN ('private', 'unlisted')`,
    ),
    check(
      "carryon_uploads_session_valid",
      sql`(${t.sessionEncrypted} IS NULL OR (${t.state} = 'uploading' AND ${t.sessionEncrypted} ~ '^v1[.][0-9a-f]{8}[.]'))
        AND (${t.source} = 'direct' OR (${t.sessionEncrypted} IS NULL AND ${t.state} <> 'uploading'))`,
    ),
    check(
      "carryon_uploads_file_valid",
      sql`(${t.source} = 'attached') OR (
          ${t.sizeBytes} BETWEEN 1 AND 274877906944
          AND ${t.contentType} ~ '^video/[a-z0-9.+-]{1,60}$'
          AND char_length(${t.fileName}) BETWEEN 1 AND 200
          AND ${t.bytesReceived} BETWEEN 0 AND ${t.sizeBytes})`,
    ),
    check(
      "carryon_uploads_video_valid",
      sql`(${t.youtubeVideoId} IS NULL OR ${t.youtubeVideoId} ~ '^[A-Za-z0-9_-]{11}$')
        AND (${t.state} NOT IN ('processing', 'ready') OR ${t.youtubeVideoId} IS NOT NULL)
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.youtubeStatus} IS NULL OR ${t.youtubeStatus} ~ '^[a-zA-Z_]{1,40}$')`,
    ),
  ],
);
