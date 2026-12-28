import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { guardians } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Event types (Phase 26A): receipt (25), notice (21), absence and fee reminder. Absence messages and reminders are off
 * until the institute turns them on (README §9.2); reminders also need the owner's approval of the wording.
 * `absence_corrected` (Phase 39) tells a guardian that an absence was corrected to present. `result` and
 * `result_corrected` (Phase 40) tell a guardian that a child's result, or a corrected one, is in the parent portal.
 * `class_cover` (Phase 50) tells a guardian that a substitute takes a class of their child during a teacher's leave.
 * `learning_note` (Phase 64) is the optional weekly note: what was taught and how to help at home.
 * `parent_update` (Phase 73) is a teacher-confirmed update about one child (progress and how to help, a milestone).
 */
export const NOTIFICATION_EVENTS = [
  "receipt",
  "notice",
  "absence",
  "absence_corrected",
  "reminder",
  "result",
  "result_corrected",
  "class_cover",
  "learning_note",
  "parent_update",
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];
const eventList = sql.raw(NOTIFICATION_EVENTS.map((e) => `'${e}'`).join(", "));
export const NOTIFICATION_CHANNELS = ["whatsapp", "email"] as const;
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
    check("notification_jobs_event_valid", sql`${t.event} IN (${eventList})`),
    check(
      "notification_jobs_channel_valid",
      sql`${t.channel} IN ('whatsapp', 'email')`,
    ),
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
    check("message_templates_event_valid", sql`${t.event} IN (${eventList})`),
    check(
      "message_templates_channel_valid",
      sql`${t.channel} IN ('whatsapp', 'email')`,
    ),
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

export const ABSENCE_MODES = ["off", "button", "auto"] as const;
export type AbsenceMode = (typeof ABSENCE_MODES)[number];

/**
 * Institute-level notification settings (Phase 26A): default quiet hours (a guardian's own saved quiet hours take
 * precedence) and the owner's approval of fee reminders. One row per institute; none means the defaults.
 */
export const REMINDER_INTERVALS = ["week", "two_weeks", "month"] as const;
export type ReminderInterval = (typeof REMINDER_INTERVALS)[number];
export const MAX_FIRST_REMINDER_DAYS = 60;

export const notificationSettings = pgTable(
  "notification_settings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    quietHoursStart: time("quiet_hours_start").notNull().default("21:00"),
    quietHoursEnd: time("quiet_hours_end").notNull().default("07:00"),
    remindersApprovedAt: timestamptz("reminders_approved_at"),
    remindersApprovedByUserId: uuid("reminders_approved_by_user_id").references(
      () => users.id,
    ),
    /** Phase 110: how often an unpaid bill is reminded, and how many days after its due date the first one goes. */
    reminderEvery: text("reminder_every")
      .$type<ReminderInterval>()
      .notNull()
      .default("week"),
    reminderFirstAfterDays: integer("reminder_first_after_days")
      .notNull()
      .default(1),
    /** Phase 39: `off` sends nothing, `button` adds the register button, `auto` also queues on submit. */
    absenceMode: text("absence_mode")
      .$type<AbsenceMode>()
      .notNull()
      .default("off"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notification_settings_tenant_key").on(t.tenantId),
    check(
      "notification_settings_quiet_hours_valid",
      sql`${t.quietHoursStart} <> ${t.quietHoursEnd}`,
    ),
    check(
      "notification_settings_absence_mode_valid",
      sql`${t.absenceMode} IN ('off', 'button', 'auto')`,
    ),
    check(
      "notification_settings_reminder_valid",
      sql`${t.reminderEvery} IN ('week', 'two_weeks', 'month') AND ${t.reminderFirstAfterDays} BETWEEN 1 AND 60`,
    ),
    check(
      "notification_settings_approval_valid",
      sql`(${t.remindersApprovedAt} IS NULL) = (${t.remindersApprovedByUserId} IS NULL)`,
    ),
  ],
);

/** Whether the institute sends an event on a channel (Phase 26A). No row: the code default (`EVENT_CHANNEL_DEFAULTS`). */
export const notificationEventChannels = pgTable(
  "notification_event_channels",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    event: text("event").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notification_event_channels_key").on(
      t.tenantId,
      t.event,
      t.channel,
    ),
    check(
      "notification_event_channels_event_valid",
      sql`${t.event} IN (${eventList})`,
    ),
    check(
      "notification_event_channels_channel_valid",
      sql`${t.channel} IN ('whatsapp', 'email')`,
    ),
  ],
);

export const OPT_OUT_CHANNELS = ["all", "whatsapp", "email"] as const;
export type OptOutChannel = (typeof OPT_OUT_CHANNELS)[number];
export const OPT_OUT_SOURCES = ["staff", "guardian", "provider"] as const;

/**
 * A guardian's opt-out (Phase 26A): from every channel (`all`) or one. Opt-out always wins over every setting and
 * preference. Never deleted: withdrawing it sets `withdrawn_at`, so the history stays. One live opt-out per channel.
 */
export const notificationOptOuts = pgTable(
  "notification_opt_outs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    guardianId: uuid("guardian_id").notNull(),
    channel: text("channel").$type<OptOutChannel>().notNull(),
    source: text("source").notNull(),
    reason: text("reason"),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notification_opt_outs_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("notification_opt_outs_live_key")
      .on(t.tenantId, t.guardianId, t.channel)
      .where(sql`${t.withdrawnAt} IS NULL`),
    foreignKey({
      name: "notification_opt_outs_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "notification_opt_outs_channel_valid",
      sql`${t.channel} IN ('all', 'whatsapp', 'email')`,
    ),
    check(
      "notification_opt_outs_source_valid",
      sql`${t.source} IN ('staff', 'guardian', 'provider')`,
    ),
    check(
      "notification_opt_outs_reason_valid",
      sql`${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 300`,
    ),
    check(
      "notification_opt_outs_withdrawn_valid",
      sql`(${t.withdrawnAt} IS NULL) = (${t.withdrawnByUserId} IS NULL)`,
    ),
  ],
);

export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
export type NotificationOptOutRow = typeof notificationOptOuts.$inferSelect;
