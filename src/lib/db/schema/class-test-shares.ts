import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { studentEnrollments } from "./applications";
import { markCorrections, marks, markSheets } from "./examinations";
import { users } from "./identity";
import { notificationJobs } from "./notifications";
import type {
  ResultNotificationEvent,
  ResultNotificationStatus,
} from "./results";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const CLASS_TEST_SHARE_STATUSES = [
  "shared",
  "corrected",
  "superseded",
  "withdrawn",
] as const;
export type ClassTestShareStatus = (typeof CLASS_TEST_SHARE_STATUSES)[number];

/**
 * One version of one student's class-test mark, shared with their parents by the subject teacher before approval
 * (ADR-0089). Not a publication: report cards, analysis and early warnings never read it. The values never change; only
 * the status moves, from current (`shared`, or `corrected` after a correction) to `superseded` or `withdrawn` (trigger).
 */
export const classTestShares = pgTable(
  "class_test_shares",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    markSheetId: uuid("mark_sheet_id").notNull(),
    examinationSubjectId: uuid("examination_subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    markId: uuid("mark_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    version: integer("version").notNull(),
    status: text("status").$type<ClassTestShareStatus>().notNull(),
    absent: boolean("absent").notNull(),
    marks: numeric("marks", { precision: 6, scale: 2 }),
    maxMarks: numeric("max_marks", { precision: 6, scale: 2 }).notNull(),
    grade: text("grade"),
    passed: boolean("passed"),
    /** The correction that made this version, when one did. */
    correctionId: uuid("correction_id"),
    sharedByUserId: uuid("shared_by_user_id")
      .notNull()
      .references(() => users.id),
    sharedAt: timestamptz("shared_at").notNull().defaultNow(),
    supersededAt: timestamptz("superseded_at"),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => users.id),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawReason: text("withdraw_reason"),
    /** `sheet`: the whole test was withdrawn, so nobody on the sheet can be shared until it is allowed again. */
    withdrawScope: text("withdraw_scope").$type<"student" | "sheet">(),
    allowedAgainByUserId: uuid("allowed_again_by_user_id").references(
      () => users.id,
    ),
    allowedAgainAt: timestamptz("allowed_again_at"),
  },
  (t) => [
    unique("class_test_shares_tenant_id_id_key").on(t.tenantId, t.id),
    unique("class_test_shares_version_key").on(t.tenantId, t.markId, t.version),
    uniqueIndex("class_test_shares_current_key")
      .on(t.tenantId, t.markId)
      .where(sql`${t.status} IN ('shared', 'corrected')`),
    index("class_test_shares_sheet_idx").on(t.tenantId, t.markSheetId),
    index("class_test_shares_enrollment_idx").on(t.tenantId, t.enrollmentId),
    foreignKey({
      name: "class_test_shares_sheet_fk",
      columns: [
        t.tenantId,
        t.markSheetId,
        t.examinationSubjectId,
        t.branchProgramId,
        t.branchId,
      ],
      foreignColumns: [
        markSheets.tenantId,
        markSheets.id,
        markSheets.examinationSubjectId,
        markSheets.branchProgramId,
        markSheets.branchId,
      ],
    }),
    foreignKey({
      name: "class_test_shares_mark_fk",
      columns: [t.tenantId, t.markId],
      foreignColumns: [marks.tenantId, marks.id],
    }),
    foreignKey({
      name: "class_test_shares_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "class_test_shares_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "class_test_shares_correction_fk",
      columns: [t.tenantId, t.correctionId],
      foreignColumns: [markCorrections.tenantId, markCorrections.id],
    }),
    check(
      "class_test_shares_values_valid",
      sql`${t.version} >= 1
        AND ${t.status} IN ('shared', 'corrected', 'superseded', 'withdrawn')
        AND ${t.absent} = (${t.marks} IS NULL)
        AND (${t.marks} IS NULL OR (${t.marks} >= 0 AND ${t.marks} <= ${t.maxMarks}))
        AND (${t.status} <> 'corrected' OR ${t.version} > 1)
        AND (${t.status} = 'superseded') = (${t.supersededAt} IS NOT NULL)`,
    ),
    check(
      "class_test_shares_withdrawal_valid",
      sql`(${t.status} = 'withdrawn') = (${t.withdrawnAt} IS NOT NULL)
        AND (${t.withdrawnAt} IS NULL) = (${t.withdrawnByUserId} IS NULL)
        AND (${t.withdrawnAt} IS NULL) = (${t.withdrawScope} IS NULL)
        AND (${t.withdrawScope} IS NULL OR ${t.withdrawScope} IN ('student', 'sheet'))
        AND (${t.withdrawnAt} IS NULL OR char_length(btrim(coalesce(${t.withdrawReason}, ''))) BETWEEN 3 AND 300)
        AND (${t.allowedAgainAt} IS NULL) = (${t.allowedAgainByUserId} IS NULL)
        AND (${t.allowedAgainAt} IS NULL OR ${t.withdrawnAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * One "result available" (or corrected) message to one guardian about one shared version, on one channel. Unique, so
 * repeated clicks and job runs send once. Holds a masked destination, never the number or the mark.
 */
export const classTestShareMessages = pgTable(
  "class_test_share_messages",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    shareId: uuid("share_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    event: text("event").$type<ResultNotificationEvent>().notNull(),
    channel: text("channel").notNull(),
    maskedDestination: text("masked_destination"),
    status: text("status").$type<ResultNotificationStatus>().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("class_test_share_messages_tenant_id_id_key").on(t.tenantId, t.id),
    unique("class_test_share_messages_key").on(
      t.tenantId,
      t.shareId,
      t.guardianId,
      t.channel,
    ),
    foreignKey({
      name: "class_test_share_messages_share_fk",
      columns: [t.tenantId, t.shareId],
      foreignColumns: [classTestShares.tenantId, classTestShares.id],
    }),
    foreignKey({
      name: "class_test_share_messages_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "class_test_share_messages_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    check(
      "class_test_share_messages_values_valid",
      sql`${t.event} IN ('result', 'result_corrected')
        AND ${t.channel} IN ('whatsapp', 'email')
        AND ${t.status} IN ('queued', 'skipped', 'cancelled')
        AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
        AND (${t.status} <> 'queued' OR ${t.jobId} IS NOT NULL)
        AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.maskedDestination} IS NULL OR char_length(${t.maskedDestination}) <= 80)`,
    ),
  ],
);

export type ClassTestShareRow = typeof classTestShares.$inferSelect;
export type ClassTestShareMessageRow =
  typeof classTestShareMessages.$inferSelect;
