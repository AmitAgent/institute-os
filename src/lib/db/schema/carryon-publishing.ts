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

/** direct: browser to YouTube (Phase 32); attached: already on YouTube; rendered: an approved Short (Phase 37). */
export const CARRYON_UPLOAD_SOURCES = [
  "direct",
  "attached",
  "rendered",
] as const;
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
      sql`${t.source} IN ('direct', 'attached', 'rendered')
        AND ${t.state} IN ('uploading', 'processing', 'ready', 'failed', 'cancelled')
        AND (${t.privacy} IN ('private', 'unlisted') OR (${t.privacy} = 'public' AND ${t.source} = 'rendered'))`,
    ),
    check(
      "carryon_uploads_session_valid",
      sql`(${t.sessionEncrypted} IS NULL OR (${t.state} = 'uploading' AND ${t.sessionEncrypted} ~ '^v1[.][0-9a-f]{8}[.]'))
        AND (${t.source} IN ('direct', 'rendered') OR (${t.sessionEncrypted} IS NULL AND ${t.state} <> 'uploading'))`,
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

export const CARRYON_THUMBNAIL_STATES = [
  "draft",
  "approved",
  "replaced",
  "rejected",
] as const;
export type CarryonThumbnailState = (typeof CARRYON_THUMBNAIL_STATES)[number];
export const CARRYON_THUMBNAIL_SENT = ["not_sent", "sent", "failed"] as const;
export type CarryonThumbnailSent = (typeof CARRYON_THUMBNAIL_SENT)[number];

/**
 * Thumbnail versions of a content project (Phase 33, ADR-0040, README §27.5). The image is in private storage under
 * the institute's prefix; this row keeps where, what it is (type, size, dimensions, checksum), the design brief it was
 * made from, who made it and how (`provider`: manual or template today; an image provider later), the approval with
 * its checklist, and whether it was sent to YouTube. At most one approved version per project. Never deleted.
 */
export const carryonThumbnails = pgTable(
  "carryon_thumbnails",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    version: integer("version").notNull(),
    provider: text("provider").notNull().default("manual"),
    brief: text("brief"),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    state: text("state")
      .$type<CarryonThumbnailState>()
      .notNull()
      .default("draft"),
    checklist: text("checklist")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamptz("approved_at"),
    youtubeStatus: text("youtube_status")
      .$type<CarryonThumbnailSent>()
      .notNull()
      .default("not_sent"),
    youtubeTargetId: text("youtube_target_id"),
    youtubeErrorCode: text("youtube_error_code"),
    sentAt: timestamptz("sent_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_thumbnails_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_thumbnails_version_key").on(
      t.tenantId,
      t.projectId,
      t.version,
    ),
    unique("carryon_thumbnails_storage_key_key").on(t.storageKey),
    uniqueIndex("carryon_thumbnails_one_approved_idx")
      .on(t.tenantId, t.projectId)
      .where(sql`${t.state} = 'approved'`),
    foreignKey({
      name: "carryon_thumbnails_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_thumbnails_key_in_tenant",
      sql`${t.storageKey} LIKE 'tenants/' || ${t.tenantId}::text || '/thumbnail/%' AND ${t.storageKey} !~ '\\.\\.'`,
    ),
    check(
      "carryon_thumbnails_file_valid",
      sql`${t.version} >= 1
        AND ${t.contentType} IN ('image/png', 'image/jpeg')
        AND ${t.sizeBytes} BETWEEN 1 AND 5242880
        AND ${t.sha256} ~ '^[0-9a-f]{64}$'
        AND ${t.width} BETWEEN 1 AND 8000 AND ${t.height} BETWEEN 1 AND 8000
        AND ${t.provider} ~ '^[a-z][a-z0-9_-]{0,29}$'
        AND (${t.brief} IS NULL OR char_length(${t.brief}) BETWEEN 1 AND 2000)`,
    ),
    check(
      "carryon_thumbnails_state_valid",
      sql`${t.state} IN ('draft', 'approved', 'replaced', 'rejected')
        AND (${t.state} IN ('approved', 'replaced')) = (${t.approvedAt} IS NOT NULL AND ${t.approvedByUserId} IS NOT NULL)
        AND (${t.state} NOT IN ('approved', 'replaced') OR cardinality(${t.checklist}) = 8)`,
    ),
    check(
      "carryon_thumbnails_sent_valid",
      sql`${t.youtubeStatus} IN ('not_sent', 'sent', 'failed')
        AND (${t.youtubeStatus} = 'not_sent' OR ${t.state} IN ('approved', 'replaced'))
        AND (${t.youtubeStatus} <> 'sent' OR (${t.sentAt} IS NOT NULL AND ${t.youtubeTargetId} IS NOT NULL))
        AND (${t.youtubeTargetId} IS NULL OR ${t.youtubeTargetId} ~ '^[A-Za-z0-9_-]{11}$')
        AND (${t.youtubeErrorCode} IS NULL OR ${t.youtubeErrorCode} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);

export const CARRYON_BROADCAST_STATES = [
  "creating",
  "scheduled",
  "failed",
  "cancelled",
] as const;
export type CarryonBroadcastState = (typeof CARRYON_BROADCAST_STATES)[number];
export const CARRYON_STREAM_ASSOCIATIONS = ["bound", "missing"] as const;
export type CarryonStreamAssociation =
  (typeof CARRYON_STREAM_ASSOCIATIONS)[number];

/**
 * A live class scheduled on YouTube (Phase 34, ADR-0041, README §23). Made from a live project's APPROVED metadata after
 * an explicit confirmation. `association` records whether YouTube reports the broadcast bound to the chosen stream
 * configuration (the one OBS uses); `life_cycle_status` mirrors YouTube's. CarryON never starts or stops a stream.
 * No stream key is stored. At most one scheduled (or being created) broadcast per project. Never deleted.
 */
export const carryonLiveBroadcasts = pgTable(
  "carryon_live_broadcasts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    projectId: uuid("project_id").notNull(),
    metadataVersion: integer("metadata_version").notNull(),
    state: text("state")
      .$type<CarryonBroadcastState>()
      .notNull()
      .default("creating"),
    scheduledStartAt: timestamptz("scheduled_start_at").notNull(),
    privacy: text("privacy").notNull(),
    youtubeBroadcastId: text("youtube_broadcast_id"),
    streamId: text("stream_id").notNull(),
    streamTitle: text("stream_title"),
    association: text("association").$type<CarryonStreamAssociation>(),
    lifeCycleStatus: text("life_cycle_status"),
    liveChatId: text("live_chat_id"),
    errorCode: text("error_code"),
    lastSyncedAt: timestamptz("last_synced_at"),
    confirmedByUserId: uuid("confirmed_by_user_id")
      .notNull()
      .references(() => users.id),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id),
    cancelledAt: timestamptz("cancelled_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_live_broadcasts_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_live_broadcasts_one_active_idx")
      .on(t.tenantId, t.projectId)
      .where(sql`${t.state} IN ('creating', 'scheduled')`),
    uniqueIndex("carryon_live_broadcasts_youtube_idx")
      .on(t.youtubeBroadcastId)
      .where(sql`${t.youtubeBroadcastId} IS NOT NULL`),
    index("carryon_live_broadcasts_sync_idx")
      .on(t.state, t.scheduledStartAt)
      .where(sql`${t.state} = 'scheduled'`),
    foreignKey({
      name: "carryon_live_broadcasts_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_live_broadcasts_values_valid",
      sql`${t.state} IN ('creating', 'scheduled', 'failed', 'cancelled')
        AND ${t.privacy} IN ('private', 'unlisted')
        AND (${t.association} IS NULL OR ${t.association} IN ('bound', 'missing'))
        AND (${t.youtubeBroadcastId} IS NULL OR ${t.youtubeBroadcastId} ~ '^[A-Za-z0-9_-]{11}$')
        AND ${t.streamId} ~ '^[A-Za-z0-9_-]{1,100}$'
        AND (${t.streamTitle} IS NULL OR char_length(${t.streamTitle}) BETWEEN 1 AND 200)
        AND (${t.lifeCycleStatus} IS NULL OR ${t.lifeCycleStatus} ~ '^[a-zA-Z_]{1,40}$')
        AND (${t.liveChatId} IS NULL OR char_length(${t.liveChatId}) BETWEEN 1 AND 200)
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')`,
    ),
    check(
      "carryon_live_broadcasts_state_valid",
      sql`(${t.state} <> 'scheduled' OR (${t.youtubeBroadcastId} IS NOT NULL AND ${t.association} IS NOT NULL))
        AND (${t.state} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`,
    ),
  ],
);
