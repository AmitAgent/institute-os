import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { notificationJobs } from "./notifications";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Parent continuity, Phase 73 (ADR-0078): update types the institute chooses, a guardian's opt-out per type,
 * teacher-confirmed updates about one child, and one communication record per guardian and channel, built on the
 * existing outbox (`notification_jobs`), never a second queue. No score, rank or comparison column anywhere.
 */
export const PARENT_UPDATE_TYPES = ["progress", "milestone"] as const;
export type ParentUpdateType = (typeof PARENT_UPDATE_TYPES)[number];
export const PARENT_UPDATE_LANGUAGES = ["both", "en", "hi"] as const;
export type ParentUpdateLanguage = (typeof PARENT_UPDATE_LANGUAGES)[number];
export const PARENT_UPDATE_STATUSES = [
  "draft",
  "confirmed",
  "withdrawn",
] as const;
export type ParentUpdateStatus = (typeof PARENT_UPDATE_STATUSES)[number];

/** The institute's choice per type. No row: the type is off. */
export const parentUpdateSettings = pgTable(
  "parent_update_settings",
  {
    tenantId: tenantIdColumn(),
    type: text("type").$type<ParentUpdateType>().notNull(),
    enabled: boolean("enabled").notNull().default(false),
    /** Frequency cap: at most one update of this type to a guardian in this many days. */
    minDaysBetween: integer("min_days_between").notNull(),
    language: text("language")
      .$type<ParentUpdateLanguage>()
      .notNull()
      .default("both"),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    primaryKey({
      name: "parent_update_settings_pkey",
      columns: [t.tenantId, t.type],
    }),
    check(
      "parent_update_settings_valid",
      sql`${t.type} IN (${list(PARENT_UPDATE_TYPES)})
        AND ${t.language} IN (${list(PARENT_UPDATE_LANGUAGES)})
        AND ${t.minDaysBetween} BETWEEN 1 AND 90`,
    ),
  ],
);

/** A guardian said "no more of this type". Deleting the row is opting back in. */
export const parentUpdateOptOuts = pgTable(
  "parent_update_opt_outs",
  {
    tenantId: tenantIdColumn(),
    guardianId: uuid("guardian_id").notNull(),
    type: text("type").$type<ParentUpdateType>().notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    primaryKey({
      name: "parent_update_opt_outs_pkey",
      columns: [t.tenantId, t.guardianId, t.type],
    }),
    foreignKey({
      name: "parent_update_opt_outs_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "parent_update_opt_outs_type_valid",
      sql`${t.type} IN (${list(PARENT_UPDATE_TYPES)})`,
    ),
  ],
);

/**
 * One update about one child, written by staff and confirmed by a teacher before anything is sent. A confirmed update
 * never changes (database trigger): to correct one, withdraw it and write another. The row is the content version.
 */
export const parentUpdates = pgTable(
  "parent_updates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    type: text("type").$type<ParentUpdateType>().notNull(),
    /** What the teacher wants the family to know. */
    body: text("body").notNull(),
    /** A practical way to help at home. */
    howToHelp: text("how_to_help").notNull().default(""),
    status: text("status")
      .$type<ParentUpdateStatus>()
      .notNull()
      .default("draft"),
    writtenByUserId: uuid("written_by_user_id")
      .notNull()
      .references(() => users.id),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id),
    confirmedAt: timestamptz("confirmed_at"),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawnReason: text("withdrawn_reason"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("parent_updates_tenant_id_id_key").on(t.tenantId, t.id),
    index("parent_updates_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "parent_updates_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    check(
      "parent_updates_valid",
      sql`${t.type} IN (${list(PARENT_UPDATE_TYPES)})
        AND ${t.status} IN (${list(PARENT_UPDATE_STATUSES)})
        AND btrim(${t.body}) <> '' AND char_length(${t.body}) <= 600
        AND char_length(${t.howToHelp}) <= 300
        AND (${t.status} = 'draft') = (${t.confirmedAt} IS NULL)
        AND (${t.confirmedAt} IS NULL) = (${t.confirmedByUserId} IS NULL)
        AND (${t.status} = 'withdrawn') = (${t.withdrawnAt} IS NOT NULL)
        AND (${t.withdrawnAt} IS NULL) = (${t.withdrawnReason} IS NULL)
        AND (${t.withdrawnReason} IS NULL OR (btrim(${t.withdrawnReason}) <> '' AND char_length(${t.withdrawnReason}) <= 300))`,
    ),
  ],
);

/**
 * One confirmed update to one guardian on one channel: queued with its outbox job, or skipped with the reason (opted
 * out of the type, frequency cap, consent or area). Delivery results live on the job's `notification_deliveries`.
 */
export const parentCommunicationRecords = pgTable(
  "parent_communication_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    updateId: uuid("update_id").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    type: text("type").$type<ParentUpdateType>().notNull(),
    channel: text("channel").notNull(),
    status: text("status").$type<"queued" | "skipped">().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    queuedByUserId: uuid("queued_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("parent_communication_records_tenant_id_id_key").on(
      t.tenantId,
      t.id,
    ),
    unique("parent_communication_records_key").on(
      t.tenantId,
      t.updateId,
      t.guardianId,
      t.channel,
    ),
    index("parent_communication_records_cap_idx").on(
      t.tenantId,
      t.guardianId,
      t.type,
      t.createdAt,
    ),
    foreignKey({
      name: "parent_communication_records_update_fk",
      columns: [t.tenantId, t.updateId],
      foreignColumns: [parentUpdates.tenantId, parentUpdates.id],
    }),
    foreignKey({
      name: "parent_communication_records_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "parent_communication_records_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "parent_communication_records_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    check(
      "parent_communication_records_valid",
      sql`${t.type} IN (${list(PARENT_UPDATE_TYPES)})
        AND ${t.channel} IN ('whatsapp', 'email')
        AND ${t.status} IN ('queued', 'skipped')
        AND (${t.status} = 'queued') = (${t.jobId} IS NOT NULL)
        AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
        AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);

export type ParentUpdateRow = typeof parentUpdates.$inferSelect;
