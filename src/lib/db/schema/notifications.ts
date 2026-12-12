import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const NOTIFICATION_EVENTS = ["receipt"] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];
export const NOTIFICATION_CHANNELS = ["whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const JOB_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * A unit of background work (Phase 25A.1, ADR-0032): one event on one channel about one resource. Holds a reference
 * (resource type and id), never a message body or a phone number. The idempotency key is unique per institute, event
 * and channel, so enqueuing twice creates one job.
 */
export const notificationJobs = pgTable(
  "notification_jobs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    event: text("event").notNull(),
    channel: text("channel").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(6),
    nextRunAt: timestamptz("next_run_at").notNull().defaultNow(),
    lockedAt: timestamptz("locked_at"),
    lockedBy: text("locked_by"),
    lastErrorCode: text("last_error_code"),
    finishedAt: timestamptz("finished_at"),
    createdByUserId: uuid("created_by_user_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notification_jobs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("notification_jobs_idempotency_key").on(
      t.tenantId,
      t.event,
      t.channel,
      t.idempotencyKey,
    ),
    index("notification_jobs_due_idx")
      .on(t.nextRunAt)
      .where(sql`${t.status} IN ('queued', 'running')`),
    index("notification_jobs_resource_idx").on(
      t.tenantId,
      t.resourceType,
      t.resourceId,
    ),
    check("notification_jobs_event_valid", sql`${t.event} IN ('receipt')`),
    check("notification_jobs_channel_valid", sql`${t.channel} IN ('whatsapp')`),
    check(
      "notification_jobs_status_valid",
      sql`${t.status} IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      "notification_jobs_key_valid",
      sql`char_length(${t.idempotencyKey}) BETWEEN 1 AND 200`,
    ),
    check(
      "notification_jobs_attempts_valid",
      sql`${t.attempts} >= 0 AND ${t.maxAttempts} BETWEEN 1 AND 20 AND ${t.attempts} <= ${t.maxAttempts}`,
    ),
    check(
      "notification_jobs_lock_valid",
      sql`(${t.status} = 'running') = (${t.lockedAt} IS NOT NULL)`,
    ),
    check(
      "notification_jobs_finished_valid",
      sql`(${t.status} IN ('succeeded', 'failed', 'cancelled')) = (${t.finishedAt} IS NOT NULL)`,
    ),
    check(
      "notification_jobs_error_valid",
      sql`${t.lastErrorCode} IS NULL OR ${t.lastErrorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
  ],
);

export type NotificationJobRow = typeof notificationJobs.$inferSelect;
