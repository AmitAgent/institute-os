import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections } from "./academics";
import { studentEnrollments } from "./applications";
import { coachingBatches } from "./coaching";
import { examinations } from "./examinations";
import { users } from "./identity";
import { notificationJobs } from "./notifications";
import { programs } from "./organisation";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Result settings per institute (Phase 40, ADR-0048). Ranks are hidden from parents unless the institute turns them
 * on; automatic parent notification on publish is off unless the institute turns it on (here, or per program or exam
 * category in `result_notify_rules`).
 */
export const resultSettings = pgTable("result_settings", {
  tenantId: tenantIdColumn().primaryKey(),
  showRanks: boolean("show_ranks").notNull().default(false),
  autoNotifyGuardians: boolean("auto_notify_guardians_on_result_publish")
    .notNull()
    .default(false),
  updatedByUserId: uuid("updated_by_user_id")
    .notNull()
    .references(() => users.id),
  createdAt: createdAtColumn(),
  updatedAt: updatedAtColumn(),
});

/**
 * An override of the institute's automatic notification setting, for one program, one exam category, or one category
 * within one program. The most specific rule wins: program + category, then program, then category, then institute.
 */
export const resultNotifyRules = pgTable(
  "result_notify_rules",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    programId: uuid("program_id"),
    category: text("category"),
    autoNotify: boolean("auto_notify").notNull(),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("result_notify_rules_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("result_notify_rules_scope_key").on(
      t.tenantId,
      sql`coalesce(${t.programId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`coalesce(${t.category}, '')`,
    ),
    foreignKey({
      name: "result_notify_rules_program_fk",
      columns: [t.tenantId, t.programId],
      foreignColumns: [programs.tenantId, programs.id],
    }),
    check(
      "result_notify_rules_scope_valid",
      sql`(${t.programId} IS NOT NULL OR ${t.category} IS NOT NULL)
        AND (${t.category} IS NULL OR ${t.category} ~ '^[a-z_]{1,40}$')`,
    ),
  ],
);

export const RESULT_PUBLICATION_STATUSES = [
  "published",
  "corrected",
  "superseded",
  "withdrawn",
] as const;
export type ResultPublicationStatus =
  (typeof RESULT_PUBLICATION_STATUSES)[number];
export const AUTO_DISTRIBUTION_STATES = [
  "off",
  "pending",
  "queued",
  "failed",
] as const;
export type AutoDistributionState = (typeof AUTO_DISTRIBUTION_STATES)[number];

/** The papers of a publication, as they were when it was published. */
export type PublishedPaper = {
  paperId: string;
  subjectId: string;
  subjectName: string;
  maxMarks: string;
  passMarks: string | null;
};

/**
 * One version of the results of one examination for one section (school) or batch (coaching). Version 1 is
 * `published`; a later version is `corrected` and turns the one before it `superseded`. `withdrawn` hides it from
 * parents. Exactly one version is current (published or corrected) at a time; earlier versions are kept, never
 * changed: only the status moves forward (trigger).
 *
 * `auto_distribution` is the outbox flag of automatic parent notification: `pending` is written in the publish
 * transaction; the jobs are created after it commits (`queued`), or the sweep in the job runner picks it up.
 */
export const resultPublications = pgTable(
  "result_publications",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    examinationId: uuid("examination_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    version: integer("version").notNull(),
    status: text("status").$type<ResultPublicationStatus>().notNull(),
    papers: jsonb("papers").$type<PublishedPaper[]>().notNull(),
    passPercent: numeric("pass_percent", { precision: 5, scale: 2 }).notNull(),
    studentCount: integer("student_count").notNull(),
    /** Why this version replaced the one before (required from version 2). */
    reason: text("reason"),
    publishedByUserId: uuid("published_by_user_id")
      .notNull()
      .references(() => users.id),
    publishedAt: timestamptz("published_at").notNull().defaultNow(),
    supersededAt: timestamptz("superseded_at"),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => users.id),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawReason: text("withdraw_reason"),
    autoDistribution: text("auto_distribution")
      .$type<AutoDistributionState>()
      .notNull()
      .default("off"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("result_publications_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("result_publications_section_version_key")
      .on(t.tenantId, t.examinationId, t.sectionId, t.version)
      .where(sql`${t.sectionId} IS NOT NULL`),
    uniqueIndex("result_publications_batch_version_key")
      .on(t.tenantId, t.examinationId, t.batchId, t.version)
      .where(sql`${t.batchId} IS NOT NULL`),
    uniqueIndex("result_publications_section_current_key")
      .on(t.tenantId, t.examinationId, t.sectionId)
      .where(
        sql`${t.sectionId} IS NOT NULL AND ${t.status} IN ('published', 'corrected')`,
      ),
    uniqueIndex("result_publications_batch_current_key")
      .on(t.tenantId, t.examinationId, t.batchId)
      .where(
        sql`${t.batchId} IS NOT NULL AND ${t.status} IN ('published', 'corrected')`,
      ),
    index("result_publications_exam_idx").on(t.tenantId, t.examinationId),
    index("result_publications_auto_idx")
      .on(t.autoDistribution)
      .where(sql`${t.autoDistribution} = 'pending'`),
    foreignKey({
      name: "result_publications_examination_fk",
      columns: [t.tenantId, t.examinationId, t.branchProgramId, t.branchId],
      foreignColumns: [
        examinations.tenantId,
        examinations.id,
        examinations.branchProgramId,
        examinations.branchId,
      ],
    }),
    foreignKey({
      name: "result_publications_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "result_publications_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "result_publications_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "result_publications_values_valid",
      sql`${t.version} >= 1 AND ${t.studentCount} >= 0
        AND ${t.status} IN (${list(RESULT_PUBLICATION_STATUSES)})
        AND ${t.autoDistribution} IN (${list(AUTO_DISTRIBUTION_STATES)})
        AND (${t.status} <> 'corrected' OR ${t.version} > 1)
        AND (${t.version} = 1 OR char_length(btrim(coalesce(${t.reason}, ''))) BETWEEN 3 AND 300)
        AND (${t.supersededAt} IS NOT NULL) = (${t.status} = 'superseded')
        AND ((${t.status} = 'withdrawn') = (${t.withdrawnAt} IS NOT NULL))
        AND (${t.withdrawnAt} IS NULL) = (${t.withdrawnByUserId} IS NULL)
        AND (${t.withdrawnAt} IS NULL OR char_length(btrim(coalesce(${t.withdrawReason}, ''))) BETWEEN 3 AND 300)`,
    ),
  ],
);

/** One subject line of a student's published result. `marks` null and not absent: no mark (never shown as zero). */
export type PublishedSubject = {
  paperId: string;
  absent: boolean;
  marks: string | null;
  grade: string | null;
  passed: boolean | null;
};

/**
 * One student's result in one publication, computed when it was published and never changed (trigger). The parent
 * portal reads only these rows, so later corrections show only once a corrected version is published.
 */
export const resultPublicationStudents = pgTable(
  "result_publication_students",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    publicationId: uuid("publication_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    subjects: jsonb("subjects").$type<PublishedSubject[]>().notNull(),
    /** Every paper has a mark or an absence. When false, the total and grade are not shown. */
    complete: boolean("complete").notNull(),
    totalObtained: numeric("total_obtained", { precision: 8, scale: 2 }),
    totalMax: numeric("total_max", { precision: 8, scale: 2 }),
    percent: numeric("percent", { precision: 5, scale: 2 }),
    grade: text("grade"),
    passed: boolean("passed"),
    rank: integer("rank"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("result_publication_students_key").on(
      t.tenantId,
      t.publicationId,
      t.enrollmentId,
    ),
    unique("result_publication_students_tenant_id_id_key").on(t.tenantId, t.id),
    index("result_publication_students_student_idx").on(
      t.tenantId,
      t.studentId,
    ),
    foreignKey({
      name: "result_publication_students_publication_fk",
      columns: [t.tenantId, t.publicationId],
      foreignColumns: [resultPublications.tenantId, resultPublications.id],
    }),
    foreignKey({
      name: "result_publication_students_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "result_publication_students_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    check(
      "result_publication_students_values_valid",
      sql`(${t.rank} IS NULL OR ${t.rank} >= 1)
        AND (${t.complete} OR (${t.totalObtained} IS NULL AND ${t.percent} IS NULL AND ${t.grade} IS NULL AND ${t.rank} IS NULL))`,
    ),
  ],
);

export const DISTRIBUTION_MODES = [
  "manual_bulk",
  "automatic_on_publish",
] as const;
export type DistributionMode = (typeof DISTRIBUTION_MODES)[number];
export const DISTRIBUTION_STATUSES = [
  "not_started",
  "preview_ready",
  "queued",
  "partially_sent",
  "completed",
  "failed",
  "cancelled",
] as const;
export type DistributionStatus = (typeof DISTRIBUTION_STATUSES)[number];

/** The groups (sections or batches) and publications a distribution covers, fixed when it was previewed. */
export type DistributionScope = {
  sectionIds: string[];
  batchIds: string[];
  publicationIds: string[];
};

/**
 * One send of "result available" messages for one examination (Phase 40): chosen by a member (`manual_bulk`) or
 * created after a publish (`automatic_on_publish`). Separate from publishing: cancelling or failing it never touches a
 * result. The counts are those of the preview; the per-recipient state is in `result_notifications`.
 */
export const resultDistributionBatches = pgTable(
  "result_distribution_batches",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    examinationId: uuid("examination_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    mode: text("mode").$type<DistributionMode>().notNull(),
    scope: jsonb("scope").$type<DistributionScope>().notNull(),
    status: text("status").$type<DistributionStatus>().notNull(),
    eligibleStudents: integer("eligible_students").notNull().default(0),
    eligibleGuardians: integer("eligible_guardians").notNull().default(0),
    excludedStudents: integer("excluded_students").notNull().default(0),
    queuedCount: integer("queued_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    initiatedByUserId: uuid("initiated_by_user_id")
      .notNull()
      .references(() => users.id),
    queuedAt: timestamptz("queued_at"),
    cancelledAt: timestamptz("cancelled_at"),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("result_distribution_batches_tenant_id_id_key").on(t.tenantId, t.id),
    index("result_distribution_batches_exam_idx").on(
      t.tenantId,
      t.examinationId,
    ),
    foreignKey({
      name: "result_distribution_batches_examination_fk",
      columns: [t.tenantId, t.examinationId, t.branchProgramId, t.branchId],
      foreignColumns: [
        examinations.tenantId,
        examinations.id,
        examinations.branchProgramId,
        examinations.branchId,
      ],
    }),
    check(
      "result_distribution_batches_values_valid",
      sql`${t.mode} IN (${list(DISTRIBUTION_MODES)})
        AND ${t.status} IN (${list(DISTRIBUTION_STATUSES)})
        AND least(${t.eligibleStudents}, ${t.eligibleGuardians}, ${t.excludedStudents}, ${t.queuedCount}, ${t.skippedCount}) >= 0
        AND (${t.cancelledAt} IS NULL) = (${t.cancelledByUserId} IS NULL)
        AND (${t.status} <> 'cancelled' OR ${t.cancelledAt} IS NOT NULL)`,
    ),
  ],
);

export const RESULT_NOTIFICATION_EVENTS = [
  "result",
  "result_corrected",
] as const;
export type ResultNotificationEvent =
  (typeof RESULT_NOTIFICATION_EVENTS)[number];
export const RESULT_NOTIFICATION_STATUSES = [
  "queued",
  "skipped",
  "cancelled",
] as const;
export type ResultNotificationStatus =
  (typeof RESULT_NOTIFICATION_STATUSES)[number];

/**
 * One "result available" message for one guardian of one student about one publication version, on one channel. The
 * key `result:<publication>:<enrollment>:<guardian>` is unique per institute and channel, so repeated clicks, repeated
 * publishes and duplicate job runs give one message per guardian and version.
 *
 * `queued` points at the job (whose delivery row holds the provider id, attempts and error); `skipped` says why not;
 * `cancelled` was stopped before sending. Stores a masked destination only, never the number or the marks.
 */
export const resultNotifications = pgTable(
  "result_notification_deliveries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    batchId: uuid("batch_id").notNull(),
    publicationId: uuid("publication_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    event: text("event").$type<ResultNotificationEvent>().notNull(),
    channel: text("channel").notNull(),
    maskedDestination: text("masked_destination"),
    template: text("template").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<ResultNotificationStatus>().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    manualRetries: integer("manual_retries").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("result_notification_deliveries_tenant_id_id_key").on(
      t.tenantId,
      t.id,
    ),
    unique("result_notification_deliveries_key").on(
      t.tenantId,
      t.channel,
      t.idempotencyKey,
    ),
    index("result_notification_deliveries_batch_idx").on(t.tenantId, t.batchId),
    index("result_notification_deliveries_publication_idx").on(
      t.tenantId,
      t.publicationId,
    ),
    foreignKey({
      name: "result_notification_deliveries_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [
        resultDistributionBatches.tenantId,
        resultDistributionBatches.id,
      ],
    }),
    foreignKey({
      name: "result_notification_deliveries_publication_fk",
      columns: [t.tenantId, t.publicationId],
      foreignColumns: [resultPublications.tenantId, resultPublications.id],
    }),
    foreignKey({
      name: "result_notification_deliveries_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "result_notification_deliveries_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "result_notification_deliveries_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    check(
      "result_notification_deliveries_values_valid",
      sql`${t.event} IN (${list(RESULT_NOTIFICATION_EVENTS)})
        AND ${t.channel} IN ('whatsapp', 'email')
        AND char_length(${t.idempotencyKey}) BETWEEN 1 AND 200
        AND ${t.template} ~ '^[a-z0-9_]{1,80}$'
        AND ${t.status} IN (${list(RESULT_NOTIFICATION_STATUSES)})
        AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
        AND (${t.status} <> 'queued' OR ${t.jobId} IS NOT NULL)
        AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.maskedDestination} IS NULL OR char_length(${t.maskedDestination}) <= 80)
        AND ${t.manualRetries} BETWEEN 0 AND 3`,
    ),
  ],
);

export type ResultPublicationRow = typeof resultPublications.$inferSelect;
export type ResultPublicationStudentRow =
  typeof resultPublicationStudents.$inferSelect;
export type ResultDistributionBatchRow =
  typeof resultDistributionBatches.$inferSelect;
export type ResultNotificationRow = typeof resultNotifications.$inferSelect;
