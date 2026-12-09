import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  time,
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
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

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
