import { sql } from "drizzle-orm";
import {
  check,
  date,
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
import { schoolSections, subjects } from "./academics";
import { coachingBatches } from "./coaching";
import { users } from "./identity";
import { branches } from "./organisation";
import { staff } from "./staff";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/** A room in a branch (Phase 24A.1, ADR-0031). Archived, never deleted. */
export const classrooms = pgTable(
  "classrooms",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    capacity: integer("capacity"),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("classrooms_tenant_id_id_key").on(t.tenantId, t.id),
    unique("classrooms_tenant_id_branch_key").on(t.tenantId, t.id, t.branchId),
    uniqueIndex("classrooms_branch_name_lower_key").on(
      t.tenantId,
      t.branchId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "classrooms_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "classrooms_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 60`,
    ),
    check(
      "classrooms_capacity_valid",
      sql`${t.capacity} IS NULL OR ${t.capacity} BETWEEN 1 AND 1000`,
    ),
  ],
);

/**
 * A named period of a branch's day ("Period 1", 08:00 to 08:40). School slots usually use one; coaching slots may use
 * free times. The institute decides its own periods (ADR-0031: nothing is hard-coded).
 */
export const timetableSessions = pgTable(
  "timetable_sessions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("timetable_sessions_tenant_id_branch_key").on(
      t.tenantId,
      t.id,
      t.branchId,
    ),
    uniqueIndex("timetable_sessions_branch_name_lower_key").on(
      t.tenantId,
      t.branchId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "timetable_sessions_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "timetable_sessions_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 40`,
    ),
    check("timetable_sessions_order", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const TIMETABLE_SLOT_STATUSES = [
  "draft",
  "published",
  "retired",
] as const;
export type TimetableSlotStatus = (typeof TIMETABLE_SLOT_STATUSES)[number];

/**
 * One weekly slot of a section or batch (Phase 24A.1, ADR-0031): a weekday, times, and optionally a subject, a
 * teacher and a room. Drafts change freely; publishing is refused while it clashes with a published slot of the same
 * teacher (any branch), room or group (database trigger). A published slot is only ever retired.
 */
export const timetableSlots = pgTable(
  "timetable_slots",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    subjectId: uuid("subject_id"),
    staffId: uuid("staff_id"),
    classroomId: uuid("classroom_id"),
    periodId: uuid("period_id"),
    weekday: integer("weekday").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    status: text("status")
      .$type<TimetableSlotStatus>()
      .notNull()
      .default("draft"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id),
    publishedAt: timestamptz("published_at"),
    retiredByUserId: uuid("retired_by_user_id").references(() => users.id),
    retiredAt: timestamptz("retired_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("timetable_slots_tenant_id_id_key").on(t.tenantId, t.id),
    index("timetable_slots_status_day_idx").on(t.tenantId, t.status, t.weekday),
    index("timetable_slots_section_idx").on(t.tenantId, t.sectionId),
    index("timetable_slots_batch_idx").on(t.tenantId, t.batchId),
    index("timetable_slots_staff_idx").on(t.tenantId, t.staffId),
    foreignKey({
      name: "timetable_slots_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "timetable_slots_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "timetable_slots_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    foreignKey({
      name: "timetable_slots_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "timetable_slots_classroom_fk",
      columns: [t.tenantId, t.classroomId, t.branchId],
      foreignColumns: [classrooms.tenantId, classrooms.id, classrooms.branchId],
    }),
    foreignKey({
      name: "timetable_slots_period_fk",
      columns: [t.tenantId, t.periodId, t.branchId],
      foreignColumns: [
        timetableSessions.tenantId,
        timetableSessions.id,
        timetableSessions.branchId,
      ],
    }),
    check(
      "timetable_slots_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check("timetable_slots_weekday", sql`${t.weekday} BETWEEN 1 AND 7`),
    check("timetable_slots_order", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "timetable_slots_status_valid",
      sql`${t.status} IN ('draft', 'published', 'retired')`,
    ),
    check(
      "timetable_slots_state_fields",
      sql`(${t.publishedByUserId} IS NULL) = (${t.publishedAt} IS NULL)
        AND (${t.status} = 'published') <= (${t.publishedAt} IS NOT NULL)
        AND (${t.status} = 'retired') = (${t.retiredAt} IS NOT NULL)
        AND (${t.retiredByUserId} IS NULL) = (${t.retiredAt} IS NULL)`,
    ),
  ],
);

export type ClassroomRow = typeof classrooms.$inferSelect;
export type TimetableSessionRow = typeof timetableSessions.$inferSelect;
export type TimetableSlotRow = typeof timetableSlots.$inferSelect;

/**
 * A unit of a subject's syllabus (Phase 24B, ADR-0031), in teaching order. Written by planners; archived, never
 * deleted, once progress refers to it.
 */
export const syllabusUnits = pgTable(
  "syllabus_units",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    subjectId: uuid("subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    title: text("title").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("syllabus_units_tenant_id_id_key").on(t.tenantId, t.id),
    unique("syllabus_units_tenant_id_pair_key").on(
      t.tenantId,
      t.id,
      t.subjectId,
      t.branchProgramId,
    ),
    uniqueIndex("syllabus_units_subject_title_lower_key").on(
      t.tenantId,
      t.subjectId,
      sql`lower(${t.title})`,
    ),
    index("syllabus_units_subject_idx").on(
      t.tenantId,
      t.subjectId,
      t.sortOrder,
    ),
    foreignKey({
      name: "syllabus_units_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    check(
      "syllabus_units_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check(
      "syllabus_units_sort_order_valid",
      sql`${t.sortOrder} BETWEEN 0 AND 1000`,
    ),
  ],
);

export const LESSON_PROGRESS_STATUSES = [
  "planned",
  "in_progress",
  "completed",
] as const;
export type LessonProgressStatus = (typeof LESSON_PROGRESS_STATUSES)[number];

/**
 * Where one class or batch is with one syllabus unit (Phase 24B): planned, in progress or completed, and who said so.
 * One row per unit and group, updated in place; every change is in the audit log.
 */
export const lessonProgress = pgTable(
  "lesson_progress",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    unitId: uuid("unit_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    status: text("status").$type<LessonProgressStatus>().notNull(),
    note: text("note"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    completedOn: date("completed_on", { mode: "string" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("lesson_progress_unit_group_key")
      .on(t.tenantId, t.unitId, t.sectionId, t.batchId)
      .nullsNotDistinct(),
    index("lesson_progress_section_idx").on(t.tenantId, t.sectionId),
    index("lesson_progress_batch_idx").on(t.tenantId, t.batchId),
    foreignKey({
      name: "lesson_progress_unit_fk",
      columns: [t.tenantId, t.unitId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        syllabusUnits.tenantId,
        syllabusUnits.id,
        syllabusUnits.subjectId,
        syllabusUnits.branchProgramId,
      ],
    }),
    foreignKey({
      name: "lesson_progress_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "lesson_progress_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "lesson_progress_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "lesson_progress_status_valid",
      sql`${t.status} IN ('planned', 'in_progress', 'completed')`,
    ),
    check(
      "lesson_progress_note_valid",
      sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`,
    ),
    check(
      "lesson_progress_completed_valid",
      sql`(${t.status} = 'completed') = (${t.completedOn} IS NOT NULL)`,
    ),
  ],
);

export type SyllabusUnitRow = typeof syllabusUnits.$inferSelect;
export type LessonProgressRow = typeof lessonProgress.$inferSelect;
