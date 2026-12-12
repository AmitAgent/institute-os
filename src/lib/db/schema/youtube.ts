import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { carryonWorkspaces } from "./carryon";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const YOUTUBE_CHANNEL_STATUSES = [
  "connected",
  "needs_reconnect",
  "disconnected",
] as const;
export type YouTubeChannelStatus = (typeof YOUTUBE_CHANNEL_STATUSES)[number];
/** What happened at Google when the channel was disconnected. */
export const YOUTUBE_REVOKE_OUTCOMES = [
  "revoked",
  "already_invalid",
  "no_token",
  "failed",
] as const;
export type YouTubeRevokeOutcome = (typeof YOUTUBE_REVOKE_OUTCOMES)[number];

/**
 * A YouTube channel connected to a CarryON workspace (Phase 30, ADR-0037). At most one live (not disconnected) channel
 * per workspace. Kept after disconnecting, as history; a disconnected row never changes again. No secret here: tokens
 * are in youtube_credentials.
 */
export const youtubeChannels = pgTable(
  "youtube_channels",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    youtubeChannelId: text("youtube_channel_id").notNull(),
    title: text("title").notNull(),
    status: text("status").$type<YouTubeChannelStatus>().notNull(),
    scopes: text("scopes").array().notNull(),
    lastErrorCode: text("last_error_code"),
    lastCheckedAt: timestamptz("last_checked_at"),
    connectedByUserId: uuid("connected_by_user_id")
      .notNull()
      .references(() => users.id),
    connectedAt: timestamptz("connected_at").notNull(),
    disconnectedByUserId: uuid("disconnected_by_user_id").references(
      () => users.id,
    ),
    disconnectedAt: timestamptz("disconnected_at"),
    revokeOutcome: text("revoke_outcome").$type<YouTubeRevokeOutcome>(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("youtube_channels_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("youtube_channels_one_live_idx")
      .on(t.tenantId, t.workspaceId)
      .where(sql`${t.status} <> 'disconnected'`),
    foreignKey({
      name: "youtube_channels_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "youtube_channels_ids_valid",
      sql`${t.youtubeChannelId} ~ '^[A-Za-z0-9_-]{10,64}$' AND char_length(btrim(${t.title})) BETWEEN 1 AND 200`,
    ),
    check(
      "youtube_channels_status_valid",
      sql`${t.status} IN ('connected', 'needs_reconnect', 'disconnected')`,
    ),
    check(
      "youtube_channels_error_valid",
      sql`${t.lastErrorCode} IS NULL OR ${t.lastErrorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
    check(
      "youtube_channels_disconnect_valid",
      sql`(${t.status} = 'disconnected') = (${t.disconnectedAt} IS NOT NULL AND ${t.disconnectedByUserId} IS NOT NULL AND ${t.revokeOutcome} IS NOT NULL) AND (${t.revokeOutcome} IS NULL OR ${t.revokeOutcome} IN ('revoked', 'already_invalid', 'no_token', 'failed'))`,
    ),
  ],
);

/**
 * The OAuth tokens of a live channel (Phase 30, ADR-0037), encrypted with AES-256-GCM (the key is in the environment,
 * never here) and bound to this institute and channel row. Never sent to a browser, logged or returned. Deleted when the
 * channel is disconnected or Google says the grant is gone.
 */
export const youtubeCredentials = pgTable(
  "youtube_credentials",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    channelId: uuid("channel_id").notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    accessExpiresAt: timestamptz("access_expires_at").notNull(),
    scopes: text("scopes").array().notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("youtube_credentials_channel_key").on(t.tenantId, t.channelId),
    foreignKey({
      name: "youtube_credentials_channel_fk",
      columns: [t.tenantId, t.channelId],
      foreignColumns: [youtubeChannels.tenantId, youtubeChannels.id],
    }),
    check(
      "youtube_credentials_encrypted",
      sql`${t.accessTokenEncrypted} ~ '^v1[.][0-9a-f]{8}[.]' AND ${t.refreshTokenEncrypted} ~ '^v1[.][0-9a-f]{8}[.]'`,
    ),
  ],
);
