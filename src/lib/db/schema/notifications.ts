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
import { guardians } from "./students";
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

/**
 * The provider's approved template for an event on a channel, per institute and language (Phase 25A.2, ADR-0032).
 * The wording lives with the provider; this holds its name and whether to use it.
 */
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    event: text("event").notNull(),
    channel: text("channel").notNull(),
    language: text("language").notNull().default("en"),
    providerTemplate: text("provider_template").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("message_templates_event_key").on(
      t.tenantId,
      t.event,
      t.channel,
      t.language,
    ),
    check("message_templates_event_valid", sql`${t.event} IN ('receipt')`),
    check("message_templates_channel_valid", sql`${t.channel} IN ('whatsapp')`),
    check(
      "message_templates_language_valid",
      sql`${t.language} ~ '^[a-z]{2}(_[A-Z]{2})?$'`,
    ),
    check(
      "message_templates_name_valid",
      sql`${t.providerTemplate} ~ '^[a-z0-9_]+$' AND char_length(${t.providerTemplate}) <= 512`,
    ),
  ],
);

export const DELIVERY_STATUSES = [
  "pending",
  "queued",
  "sent",
  "delivered",
  "read",
  "failed",
  "retry_scheduled",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * One message to one guardian for one job (Phase 25A.2, ADR-0032). Its state only moves forward (database trigger).
 * Never stores the phone number or the message text: the guardian id, the provider's message id and an error code.
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    jobId: uuid("job_id").notNull(),
    event: text("event").notNull(),
    channel: text("channel").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    providerMessageId: text("provider_message_id"),
    errorCode: text("error_code"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamptz("sent_at"),
    deliveredAt: timestamptz("delivered_at"),
    readAt: timestamptz("read_at"),
    failedAt: timestamptz("failed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notification_deliveries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("notification_deliveries_job_guardian_key").on(
      t.tenantId,
      t.jobId,
      t.guardianId,
    ),
    uniqueIndex("notification_deliveries_provider_id_key")
      .on(t.providerMessageId)
      .where(sql`${t.providerMessageId} IS NOT NULL`),
    index("notification_deliveries_resource_idx").on(
      t.tenantId,
      t.resourceType,
      t.resourceId,
    ),
    index("notification_deliveries_month_idx").on(t.tenantId, t.sentAt),
    foreignKey({
      name: "notification_deliveries_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    foreignKey({
      name: "notification_deliveries_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "notification_deliveries_status_valid",
      sql`${t.status} IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'retry_scheduled')`,
    ),
    check(
      "notification_deliveries_error_valid",
      sql`${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
    check(
      "notification_deliveries_provider_id_valid",
      sql`${t.providerMessageId} IS NULL OR char_length(${t.providerMessageId}) BETWEEN 1 AND 200`,
    ),
    check(
      "notification_deliveries_failed_valid",
      sql`(${t.status} = 'failed') = (${t.failedAt} IS NOT NULL)`,
    ),
  ],
);

export type MessageTemplateRow = typeof messageTemplates.$inferSelect;
export type NotificationDeliveryRow =
  typeof notificationDeliveries.$inferSelect;
