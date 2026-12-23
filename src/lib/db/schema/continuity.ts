import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { subjects } from "./academics";
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { learningItems } from "./learning";
import { lessonRecords } from "./lessons";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Learning continuity, Phase 69 (ADR-0074): what each student was given to do and what became of it. Practice is not
 * copied here: the history reads `student_attempts` (Phase 62). Every status stays its own; "not assigned" and "not
 * recorded" are what the absence of a row means, never stored. A change keeps the earlier version.
 */
export const WORK_KINDS = [
  "class_activity",
  "homework",
  "reading",
  "project",
] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** Stored statuses. The full list shown to people adds `not_assigned` and `not_recorded`. */
export const WORK_STATUSES = [
  "pending",
  "submitted",
  "reviewed",
  "excused",
  "not_attempted",
  "demonstrated_difficulty",
] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export type ShownWorkStatus = WorkStatus | "not_assigned" | "not_recorded";

export const WORK_SOURCES = [
  "student_submitted",
  "guardian_submitted",
  "teacher_entered_paper",
  "teacher_observation",
  "automatically_checked",
] as const;
export type WorkSource = (typeof WORK_SOURCES)[number];

const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

export const studentActivityRecords = pgTable(
  "student_activity_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    kind: text("kind").$type<WorkKind>().notNull(),
    learningItemId: uuid("learning_item_id"),
    lessonRecordId: uuid("lesson_record_id"),
    subjectId: uuid("subject_id"),
    /** For work that is not a homework item (class activity, reading, project). */
    title: text("title").notNull().default(""),
    assignedOn: date("assigned_on", { mode: "string" }).notNull(),
    status: text("status").$type<WorkStatus>().notNull(),
    source: text("source").$type<WorkSource>().notNull(),
    /** What the student or guardian wrote when handing it in. */
    note: text("note").notNull().default(""),
    /** The teacher's comment, shown to the student and the family. */
    teacherComment: text("teacher_comment").notNull().default(""),
    /** Staff only: never shown to students or families. */
    internalNote: text("internal_note").notNull().default(""),
    excusedReason: text("excused_reason"),
    version: integer("version").notNull().default(1),
    changeReason: text("change_reason"),
    statusChangedByUserId: uuid("status_changed_by_user_id")
      .notNull()
      .references(() => users.id),
    statusChangedAt: timestamptz("status_changed_at").notNull().defaultNow(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("student_activity_records_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("student_activity_records_item_key")
      .on(t.tenantId, t.enrollmentId, t.learningItemId)
      .where(sql`${t.learningItemId} IS NOT NULL`),
    index("student_activity_records_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
      t.assignedOn,
    ),
    foreignKey({
      name: "student_activity_records_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_activity_records_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "student_activity_records_item_fk",
      columns: [t.tenantId, t.learningItemId],
      foreignColumns: [learningItems.tenantId, learningItems.id],
    }),
    foreignKey({
      name: "student_activity_records_lesson_fk",
      columns: [t.tenantId, t.lessonRecordId],
      foreignColumns: [lessonRecords.tenantId, lessonRecords.id],
    }),
    foreignKey({
      name: "student_activity_records_subject_fk",
      columns: [t.tenantId, t.subjectId],
      foreignColumns: [subjects.tenantId, subjects.id],
    }),
    check(
      "student_activity_records_kind_valid",
      sql`${t.kind} IN (${list(WORK_KINDS)})`,
    ),
    check(
      "student_activity_records_status_valid",
      sql`${t.status} IN (${list(WORK_STATUSES)})`,
    ),
    check(
      "student_activity_records_source_valid",
      sql`${t.source} IN (${list(WORK_SOURCES)})`,
    ),
    check(
      "student_activity_records_reference_valid",
      sql`(${t.kind} = 'homework') = (${t.learningItemId} IS NOT NULL)
        AND (${t.kind} = 'homework' OR (btrim(${t.title}) <> '' AND char_length(${t.title}) <= 200))`,
    ),
    check(
      "student_activity_records_text_valid",
      sql`char_length(${t.note}) <= 500 AND char_length(${t.teacherComment}) <= 500 AND char_length(${t.internalNote}) <= 500`,
    ),
    check(
      "student_activity_records_excused_needs_reason",
      sql`(${t.status} = 'excused') = (${t.excusedReason} IS NOT NULL)
        AND (${t.excusedReason} IS NULL OR (btrim(${t.excusedReason}) <> '' AND char_length(${t.excusedReason}) <= 200))`,
    ),
    check(
      "student_activity_records_family_source",
      sql`${t.source} NOT IN ('student_submitted', 'guardian_submitted') OR ${t.status} = 'submitted' OR ${t.version} > 1`,
    ),
    check(
      "student_activity_records_change_reason_length",
      sql`${t.changeReason} IS NULL OR char_length(${t.changeReason}) <= 300`,
    ),
  ],
);

/** Every earlier version of an activity record, written by the database on each change. */
export const studentActivityRecordVersions = pgTable(
  "student_activity_record_versions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    recordId: uuid("record_id").notNull(),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("student_activity_record_versions_key").on(
      t.tenantId,
      t.recordId,
      t.version,
    ),
    foreignKey({
      name: "student_activity_record_versions_record_fk",
      columns: [t.tenantId, t.recordId],
      foreignColumns: [
        studentActivityRecords.tenantId,
        studentActivityRecords.id,
      ],
    }),
  ],
);
