import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections } from "./academics";
import { learningActivities } from "./activities";
import { studentEnrollments } from "./applications";
import { coachingBatches } from "./coaching";
import { users } from "./identity";
import { concepts } from "./lessons";
import { studentAttempts } from "./practice";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Student experience, Phase 72 (ADR-0077): choice, optional creative work, voluntary interests and reflection. There is
 * no streak, point, badge, rank or leaderboard anywhere (a test reads every table), reflections are never graded, and
 * interests are only ever given by the student or a guardian, never inferred.
 */

/** The two or three activities a teacher lets a class choose between for one concept. No row: suitable ones are offered. */
export const activityChoiceSets = pgTable(
  "activity_choice_sets",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    conceptId: uuid("concept_id").notNull(),
    activityIds: jsonb("activity_ids").$type<string[]>().notNull(),
    setByUserId: uuid("set_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("activity_choice_sets_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("activity_choice_sets_section_key")
      .on(t.tenantId, t.sectionId, t.conceptId)
      .where(sql`${t.sectionId} IS NOT NULL`),
    uniqueIndex("activity_choice_sets_batch_key")
      .on(t.tenantId, t.batchId, t.conceptId)
      .where(sql`${t.batchId} IS NOT NULL`),
    foreignKey({
      name: "activity_choice_sets_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "activity_choice_sets_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "activity_choice_sets_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "activity_choice_sets_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)
        AND jsonb_typeof(${t.activityIds}) = 'array' AND jsonb_array_length(${t.activityIds}) BETWEEN 1 AND 3`,
    ),
  ],
);

export const CREATIVE_KINDS = ["draw", "build", "make", "explain"] as const;
export type CreativeKind = (typeof CREATIVE_KINDS)[number];

/** An optional creative task for a class: always done away from the screen; the teacher records what came of it. */
export const creativeTasks = pgTable(
  "creative_tasks",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    conceptId: uuid("concept_id"),
    kind: text("kind").$type<CreativeKind>().notNull(),
    title: text("title").notNull(),
    instructions: text("instructions").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("creative_tasks_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "creative_tasks_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "creative_tasks_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "creative_tasks_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "creative_tasks_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)
        AND ${t.kind} IN (${list(CREATIVE_KINDS)})
        AND btrim(${t.title}) <> '' AND char_length(${t.title}) <= 120
        AND btrim(${t.instructions}) <> '' AND char_length(${t.instructions}) <= 800`,
    ),
  ],
);

/** A voluntary interest, added by the student or a guardian and deleted by either at any time. */
export const studentInterests = pgTable(
  "student_interests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    interest: text("interest").notNull(),
    addedBy: text("added_by").$type<"student" | "guardian">().notNull(),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex("student_interests_key").on(
      t.tenantId,
      t.studentId,
      sql`lower(${t.interest})`,
    ),
    foreignKey({
      name: "student_interests_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    check(
      "student_interests_valid",
      sql`${t.addedBy} IN ('student', 'guardian')
        AND btrim(${t.interest}) <> '' AND char_length(${t.interest}) <= 40`,
    ),
  ],
);

export const REFLECTION_PROMPTS = ["easy", "tricky", "next"] as const;
export type ReflectionPrompt = (typeof REFLECTION_PROMPTS)[number];

/** A voluntary reflection after practice. Never graded: there is nowhere to put a grade. The student may delete it. */
export const studentReflections = pgTable(
  "student_reflections",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    answers: jsonb("answers")
      .$type<Partial<Record<ReflectionPrompt, string>>>()
      .notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("student_reflections_attempt_key").on(t.tenantId, t.attemptId),
    index("student_reflections_enrollment_idx").on(t.tenantId, t.enrollmentId),
    foreignKey({
      name: "student_reflections_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_reflections_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "student_reflections_attempt_fk",
      columns: [t.tenantId, t.attemptId],
      foreignColumns: [studentAttempts.tenantId, studentAttempts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "student_reflections_activity_fk",
      columns: [t.tenantId, t.activityId],
      foreignColumns: [learningActivities.tenantId, learningActivities.id],
    }),
    check(
      "student_reflections_answers_valid",
      sql`jsonb_typeof(${t.answers}) = 'object' AND pg_column_size(${t.answers}) <= 2000`,
    ),
  ],
);
