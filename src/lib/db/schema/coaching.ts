import { sql } from "drizzle-orm";
import {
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
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { subjects } from "./academics";
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/** Coaching structure (Phase 13A). Kept apart from school classes and sections. */
export const coachingCourses = pgTable(
  "coaching_courses",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    name: text("name").notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("coaching_courses_tenant_id_id_key").on(t.tenantId, t.id),
    unique("coaching_courses_tenant_id_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    unique("coaching_courses_tenant_id_id_pair_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
    ),
    uniqueIndex("coaching_courses_pair_name_lower_key").on(
      t.tenantId,
      t.branchProgramId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "coaching_courses_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    check(
      "coaching_courses_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 50`,
    ),
  ],
);

export const coachingBatches = pgTable(
  "coaching_batches",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    courseId: uuid("course_id").notNull(),
    name: text("name").notNull(),
    capacity: integer("capacity"),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("coaching_batches_tenant_id_id_key").on(t.tenantId, t.id),
    unique("coaching_batches_tenant_id_id_course_key").on(
      t.tenantId,
      t.id,
      t.courseId,
    ),
    uniqueIndex("coaching_batches_course_name_lower_key").on(
      t.tenantId,
      t.courseId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "coaching_batches_course_fk",
      columns: [t.tenantId, t.courseId],
      foreignColumns: [coachingCourses.tenantId, coachingCourses.id],
    }),
    check(
      "coaching_batches_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 50`,
    ),
    check(
      "coaching_batches_capacity_positive",
      sql`${t.capacity} IS NULL OR ${t.capacity} > 0`,
    ),
  ],
);

/** One weekly slot. weekday: 1 = Monday ... 7 = Sunday. */
export const coachingBatchSlots = pgTable(
  "coaching_batch_slots",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    batchId: uuid("batch_id").notNull(),
    weekday: integer("weekday").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    room: text("room"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("coaching_batch_slots_start_key").on(
      t.tenantId,
      t.batchId,
      t.weekday,
      t.startsAt,
    ),
    foreignKey({
      name: "coaching_batch_slots_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check("coaching_batch_slots_weekday", sql`${t.weekday} BETWEEN 1 AND 7`),
    check("coaching_batch_slots_order", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * Which Phase 12 subjects a course teaches. The course and the subject must sit under the SAME branch-program pair;
 * the database enforces that through the two composite foreign keys below.
 */
export const coachingCourseSubjects = pgTable(
  "coaching_course_subjects",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    courseId: uuid("course_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("coaching_course_subjects_key").on(
      t.tenantId,
      t.courseId,
      t.subjectId,
    ),
    foreignKey({
      name: "coaching_course_subjects_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
      ],
    }),
    foreignKey({
      name: "coaching_course_subjects_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
  ],
);

/**
 * Which batches an enrollment is in (Phase 13B.1). One row per period: ending or moving an assignment closes the
 * row (ended_at) and a move opens a new one, so history is kept and rows are never deleted. The composite foreign
 * keys make the database prove the enrollment, the batch, its course and the branch-program pair all agree.
 * Seat limits come in 13B.2.
 */
export const enrollmentBatchAssignments = pgTable(
  "enrollment_batch_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enrollmentId: uuid("enrollment_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    courseId: uuid("course_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    assignedByUserId: uuid("assigned_by_user_id")
      .notNull()
      .references(() => users.id),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    endedAt: timestamptz("ended_at"),
    endedByUserId: uuid("ended_by_user_id").references(() => users.id),
    /** 'ended' = taken out of the batch; 'moved' = replaced by another batch. */
    endReason: text("end_reason"),
  },
  (t) => [
    foreignKey({
      name: "enrollment_batch_assignments_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId, t.branchProgramId, t.branchId],
      foreignColumns: [
        studentEnrollments.tenantId,
        studentEnrollments.id,
        studentEnrollments.branchProgramId,
        studentEnrollments.branchId,
      ],
    }),
    foreignKey({
      name: "enrollment_batch_assignments_batch_fk",
      columns: [t.tenantId, t.batchId, t.courseId],
      foreignColumns: [
        coachingBatches.tenantId,
        coachingBatches.id,
        coachingBatches.courseId,
      ],
    }),
    foreignKey({
      name: "enrollment_batch_assignments_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId, t.branchId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
        coachingCourses.branchId,
      ],
    }),
    // One OPEN assignment per enrollment and batch. Several batches, even in one course, are allowed.
    uniqueIndex("enrollment_batch_assignments_open_key")
      .on(t.tenantId, t.enrollmentId, t.batchId)
      .where(sql`${t.endedAt} IS NULL`),
    index("enrollment_batch_assignments_batch_open_idx")
      .on(t.tenantId, t.batchId)
      .where(sql`${t.endedAt} IS NULL`),
    index("enrollment_batch_assignments_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
    ),
    check(
      "enrollment_batch_assignments_end_reason_valid",
      sql`${t.endReason} IS NULL OR ${t.endReason} IN ('ended', 'moved')`,
    ),
    check(
      "enrollment_batch_assignments_ended_consistent",
      sql`(${t.endedAt} IS NULL
        AND ${t.endedByUserId} IS NULL
        AND ${t.endReason} IS NULL)
        OR (${t.endedAt} IS NOT NULL
        AND ${t.endedByUserId} IS NOT NULL
        AND ${t.endReason} IS NOT NULL)`,
    ),
    check(
      "enrollment_batch_assignments_ended_order",
      sql`${t.endedAt} IS NULL OR ${t.endedAt} >= ${t.startedAt}`,
    ),
  ],
);
