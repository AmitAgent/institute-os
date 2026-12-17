import { sql } from "drizzle-orm";
import {
  boolean,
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
import { aiUsageLogs } from "./carryon";
import { carryonLiveBroadcasts } from "./carryon-publishing";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Live chat assistant (Phase 35, ADR-0042; auto reply ADR-0046). Modes: ignore, draft_only, human_approval and
 * auto_reply (study questions answered and posted without a person; institute and sensitive questions still wait for
 * the teacher). Chat messages and drafts are kept 7 days. Viewer names are shown as YouTube shows them and are never
 * matched to students.
 */
export const CARRYON_CHAT_MODES = [
  "ignore",
  "draft_only",
  "human_approval",
  "auto_reply",
] as const;
export type CarryonChatMode = (typeof CARRYON_CHAT_MODES)[number];
export const CARRYON_CHAT_SESSION_STATES = [
  "running",
  "stopped",
  "ended",
] as const;
export type CarryonChatSessionState =
  (typeof CARRYON_CHAT_SESSION_STATES)[number];
export const CARRYON_CHAT_CATEGORIES = [
  "ignored",
  "question",
  "numerical",
  "next_topic",
  "technical",
  "escalated",
  "unclear",
] as const;
export type CarryonChatCategory = (typeof CARRYON_CHAT_CATEGORIES)[number];
export const CARRYON_DRAFT_STATES = [
  "pending",
  "sent",
  "discarded",
  "failed",
] as const;
export type CarryonDraftState = (typeof CARRYON_DRAFT_STATES)[number];

export const carryonChatSessions = pgTable(
  "carryon_chat_sessions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    broadcastId: uuid("broadcast_id").notNull(),
    liveChatId: text("live_chat_id").notNull(),
    mode: text("mode").$type<CarryonChatMode>().notNull(),
    state: text("state")
      .$type<CarryonChatSessionState>()
      .notNull()
      .default("running"),
    /** What the teacher says this class covers; the only context AI drafts may use. */
    lessonContext: text("lesson_context").notNull(),
    maxDrafts: integer("max_drafts").notNull(),
    pageToken: text("page_token"),
    pollIntervalMs: integer("poll_interval_ms").notNull().default(10000),
    nextPollAt: timestamptz("next_poll_at").notNull().defaultNow(),
    lastPolledAt: timestamptz("last_polled_at"),
    failures: integer("failures").notNull().default(0),
    lastError: text("last_error"),
    messagesSeen: integer("messages_seen").notNull().default(0),
    draftsMade: integer("drafts_made").notNull().default(0),
    startedByUserId: uuid("started_by_user_id")
      .notNull()
      .references(() => users.id),
    stoppedByUserId: uuid("stopped_by_user_id").references(() => users.id),
    endedAt: timestamptz("ended_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_chat_sessions_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_chat_sessions_one_running_idx")
      .on(t.tenantId, t.broadcastId)
      .where(sql`${t.state} = 'running'`),
    index("carryon_chat_sessions_due_idx")
      .on(t.nextPollAt)
      .where(sql`${t.state} = 'running'`),
    foreignKey({
      name: "carryon_chat_sessions_broadcast_fk",
      columns: [t.tenantId, t.broadcastId],
      foreignColumns: [
        carryonLiveBroadcasts.tenantId,
        carryonLiveBroadcasts.id,
      ],
    }),
    check(
      "carryon_chat_sessions_values_valid",
      sql`${t.mode} IN ('ignore', 'draft_only', 'human_approval', 'auto_reply')
        AND ${t.state} IN ('running', 'stopped', 'ended')
        AND char_length(${t.lessonContext}) BETWEEN 1 AND 4000
        AND ${t.maxDrafts} BETWEEN 1 AND 200
        AND ${t.draftsMade} BETWEEN 0 AND ${t.maxDrafts}
        AND ${t.messagesSeen} >= 0
        AND ${t.pollIntervalMs} BETWEEN 1000 AND 600000
        AND ${t.failures} BETWEEN 0 AND 100
        AND char_length(${t.liveChatId}) BETWEEN 1 AND 200
        AND (${t.pageToken} IS NULL OR char_length(${t.pageToken}) BETWEEN 1 AND 500)
        AND (${t.lastError} IS NULL OR ${t.lastError} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.state} = 'running') = (${t.endedAt} IS NULL)`,
    ),
  ],
);

export const carryonChatMessages = pgTable(
  "carryon_chat_messages",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sessionId: uuid("session_id").notNull(),
    youtubeMessageId: text("youtube_message_id").notNull(),
    authorName: text("author_name").notNull(),
    text: text("text").notNull(),
    publishedAt: timestamptz("published_at").notNull(),
    category: text("category").$type<CarryonChatCategory>().notNull(),
    /** Why it was escalated or not drafted (a code such as fees, injection, not_in_lesson, limit_reached). */
    reason: text("reason"),
    /** The teacher saw an escalation and cleared it. */
    handled: boolean("handled").notNull().default(false),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("carryon_chat_messages_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_chat_messages_once_idx").on(
      t.sessionId,
      t.youtubeMessageId,
    ),
    index("carryon_chat_messages_session_idx").on(
      t.tenantId,
      t.sessionId,
      t.publishedAt,
    ),
    index("carryon_chat_messages_retention_idx").on(t.createdAt),
    foreignKey({
      name: "carryon_chat_messages_session_fk",
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [carryonChatSessions.tenantId, carryonChatSessions.id],
    }),
    check(
      "carryon_chat_messages_values_valid",
      sql`${t.category} IN ('ignored', 'question', 'numerical', 'next_topic', 'technical', 'escalated', 'unclear')
        AND char_length(${t.youtubeMessageId}) BETWEEN 1 AND 200
        AND char_length(${t.authorName}) <= 100
        AND char_length(${t.text}) <= 800
        AND (${t.reason} IS NULL OR ${t.reason} ~ '^[a-z0-9_]{1,40}$')`,
    ),
  ],
);

export const carryonReplyDrafts = pgTable(
  "carryon_reply_drafts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sessionId: uuid("session_id").notNull(),
    messageId: uuid("message_id").notNull(),
    state: text("state")
      .$type<CarryonDraftState>()
      .notNull()
      .default("pending"),
    text: text("text").notNull(),
    edited: boolean("edited").notNull().default(false),
    /** Posted by auto_reply mode without a person; decided_by is then the teacher who started that session. */
    sentAutomatically: boolean("sent_automatically").notNull().default(false),
    /** Written by the teacher in reply to a "needs you" message (not by AI). */
    byTeacher: boolean("by_teacher").notNull().default(false),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    youtubeReplyId: text("youtube_reply_id"),
    errorCode: text("error_code"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_reply_drafts_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("carryon_reply_drafts_one_per_message_idx").on(t.messageId),
    index("carryon_reply_drafts_session_idx").on(
      t.tenantId,
      t.sessionId,
      t.state,
    ),
    foreignKey({
      name: "carryon_reply_drafts_session_fk",
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [carryonChatSessions.tenantId, carryonChatSessions.id],
    }),
    foreignKey({
      name: "carryon_reply_drafts_message_fk",
      columns: [t.tenantId, t.messageId],
      foreignColumns: [carryonChatMessages.tenantId, carryonChatMessages.id],
    }).onDelete("cascade"),
    check(
      "carryon_reply_drafts_values_valid",
      sql`${t.state} IN ('pending', 'sent', 'discarded', 'failed')
        AND char_length(${t.text}) BETWEEN 1 AND 200
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.youtubeReplyId} IS NULL OR char_length(${t.youtubeReplyId}) BETWEEN 1 AND 200)
        AND (${t.state} = 'pending') = (${t.decidedAt} IS NULL)
        AND (${t.state} = 'sent') = (${t.youtubeReplyId} IS NOT NULL)
        AND (${t.state} <> 'sent' OR ${t.decidedByUserId} IS NOT NULL)
        AND (NOT ${t.sentAutomatically} OR ${t.state} IN ('sent', 'failed'))
        AND NOT (${t.sentAutomatically} AND ${t.byTeacher})`,
    ),
  ],
);
