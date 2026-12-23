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
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections } from "./academics";
import { studentEnrollments } from "./applications";
import { coachingBatches } from "./coaching";
import { users } from "./identity";
import { learningRecommendations } from "./insights";
import { concepts } from "./lessons";
import { notificationJobs } from "./notifications";
import { guardians, students } from "./students";
import { tasks } from "./tasks";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 64 (ADR-0069): what a teacher did about a concept for a class, a small group or one child, and
 * whether it helped (a follow-up that links back to evidence recorded after it). Every change keeps the earlier
 * version. The weekly parent note tells families what was taught and how to help at home, from confirmed lessons and
 * teacher-written tips only: no marks, ranks or comparisons.
 */
export const INTERVENTION_ACTIONS = [
  "reteach",
  "small_group",
  "extra_practice",
  "parent_conversation",
  "other",
] as const;
export type InterventionAction = (typeof INTERVENTION_ACTIONS)[number];
export const INTERVENTION_STATUSES = ["planned", "done", "cancelled"] as const;
export type InterventionStatus = (typeof INTERVENTION_STATUSES)[number];

export const interventionRecords = pgTable(
  "intervention_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    branchId: uuid("branch_id").notNull(),
    action: text("action").$type<InterventionAction>().notNull(),
    plan: text("plan").notNull(),
    status: text("status")
      .$type<InterventionStatus>()
      .notNull()
      .default("planned"),
    plannedOn: date("planned_on", { mode: "string" }).notNull(),
    doneOn: date("done_on", { mode: "string" }),
    outcomeNote: text("outcome_note"),
    followUpOn: date("follow_up_on", { mode: "string" }),
    followUpDoneAt: timestamptz("follow_up_done_at"),
    followUpNote: text("follow_up_note"),
    /** Evidence recorded after the intervention that the follow-up looked at. */
    followUpEvidenceIds: jsonb("follow_up_evidence_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    recommendationId: uuid("recommendation_id"),
    /** The task raised when the follow-up became overdue (Phase 27 engine). */
    taskId: uuid("task_id"),
    version: integer("version").notNull().default(1),
    /** Why the last change was made (required for a correction). */
    changeReason: text("change_reason"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("intervention_records_tenant_id_id_key").on(t.tenantId, t.id),
    index("intervention_records_follow_up_idx").on(
      t.tenantId,
      t.status,
      t.followUpOn,
    ),
    index("intervention_records_concept_idx").on(t.tenantId, t.conceptId),
    foreignKey({
      name: "intervention_records_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "intervention_records_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "intervention_records_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "intervention_records_recommendation_fk",
      columns: [t.tenantId, t.recommendationId],
      foreignColumns: [
        learningRecommendations.tenantId,
        learningRecommendations.id,
      ],
    }),
    foreignKey({
      name: "intervention_records_task_fk",
      columns: [t.tenantId, t.taskId],
      foreignColumns: [tasks.tenantId, tasks.id],
    }),
    check(
      "intervention_records_one_group",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "intervention_records_values_valid",
      sql`${t.action} IN ('reteach', 'small_group', 'extra_practice', 'parent_conversation', 'other')
        AND ${t.status} IN ('planned', 'done', 'cancelled')
        AND btrim(${t.plan}) <> '' AND char_length(${t.plan}) <= 500
        AND (${t.status} = 'done') = (${t.doneOn} IS NOT NULL)
        AND (${t.outcomeNote} IS NULL OR char_length(${t.outcomeNote}) <= 600)
        AND (${t.followUpNote} IS NULL OR char_length(${t.followUpNote}) <= 600)
        AND (${t.followUpDoneAt} IS NULL) = (${t.followUpNote} IS NULL)
        AND (${t.followUpDoneAt} IS NULL OR ${t.status} = 'done')
        AND (${t.followUpOn} IS NULL OR ${t.followUpOn} >= ${t.plannedOn})
        AND (${t.doneOn} IS NULL OR ${t.doneOn} >= ${t.plannedOn})
        AND (${t.changeReason} IS NULL OR char_length(${t.changeReason}) <= 300)
        AND jsonb_typeof(${t.followUpEvidenceIds}) = 'array' AND jsonb_array_length(${t.followUpEvidenceIds}) <= 50
        AND ${t.version} >= 1`,
    ),
  ],
);

/** The children an intervention was for; none means the whole class or batch. Fixed once made. */
export const interventionStudents = pgTable(
  "intervention_students",
  {
    tenantId: tenantIdColumn(),
    interventionId: uuid("intervention_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("intervention_students_key").on(
      t.tenantId,
      t.interventionId,
      t.enrollmentId,
    ),
    index("intervention_students_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
    ),
    foreignKey({
      name: "intervention_students_intervention_fk",
      columns: [t.tenantId, t.interventionId],
      foreignColumns: [interventionRecords.tenantId, interventionRecords.id],
    }),
    foreignKey({
      name: "intervention_students_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "intervention_students_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
  ],
);

/** Every earlier version of an intervention, written by the database on each change. */
export const interventionVersions = pgTable(
  "intervention_versions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    interventionId: uuid("intervention_id").notNull(),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    replacedByUserId: uuid("replaced_by_user_id")
      .notNull()
      .references(() => users.id),
    replacedAt: timestamptz("replaced_at").notNull().defaultNow(),
  },
  (t) => [
    unique("intervention_versions_key").on(
      t.tenantId,
      t.interventionId,
      t.version,
    ),
    foreignKey({
      name: "intervention_versions_intervention_fk",
      columns: [t.tenantId, t.interventionId],
      foreignColumns: [interventionRecords.tenantId, interventionRecords.id],
    }),
  ],
);

export const HOME_TIP_LANGUAGES = ["en", "hi"] as const;
export type HomeTipLanguage = (typeof HOME_TIP_LANGUAGES)[number];

/** "How to help at home" for one concept, in one language, written by a teacher. The only free text in the note. */
export const homeTips = pgTable(
  "home_tips",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    language: text("language").$type<HomeTipLanguage>().notNull(),
    tip: text("tip").notNull(),
    writtenByUserId: uuid("written_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("home_tips_concept_language_key").on(
      t.tenantId,
      t.conceptId,
      t.language,
    ),
    foreignKey({
      name: "home_tips_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "home_tips_values_valid",
      sql`${t.language} IN ('en', 'hi') AND btrim(${t.tip}) <> '' AND char_length(${t.tip}) <= 300 AND ${t.tip} !~ '[<>]'`,
    ),
  ],
);

export type LearningNoteItem = {
  child: string;
  subject: string;
  concept: string;
  tipEn: string;
  tipHi: string;
};

export const LEARNING_NOTE_STATUSES = ["queued", "skipped"] as const;
export type LearningNoteStatus = (typeof LEARNING_NOTE_STATUSES)[number];

/**
 * One weekly learning note to one guardian, on one channel, for one week (Monday), covering each of their children the
 * note may speak about. What it says is fixed when it is made: concept titles taught that week from confirmed lessons
 * and teacher-written tips. One per guardian, week and channel, so a week is never sent twice; a skipped guardian is
 * kept with the reason. `student_id` is the child whose guardian link the send is checked against. Never changed
 * except by queuing a skipped row; never deleted.
 */
export const weeklyLearningNotes = pgTable(
  "weekly_learning_notes",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    channel: text("channel").notNull(),
    /** [{child, subject, concept, tipEn, tipHi}] */
    items: jsonb("items").$type<LearningNoteItem[]>().notNull(),
    status: text("status").$type<LearningNoteStatus>().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("weekly_learning_notes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("weekly_learning_notes_key").on(
      t.tenantId,
      t.guardianId,
      t.weekStart,
      t.channel,
    ),
    foreignKey({
      name: "weekly_learning_notes_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "weekly_learning_notes_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "weekly_learning_notes_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    check(
      "weekly_learning_notes_values_valid",
      sql`${t.channel} IN ('whatsapp', 'email')
        AND extract(isodow from ${t.weekStart}) = 1
        AND jsonb_typeof(${t.items}) = 'array' AND jsonb_array_length(${t.items}) BETWEEN 1 AND 40
        AND pg_column_size(${t.items}) <= 32768
        AND ${t.status} IN ('queued', 'skipped')
        AND (${t.status} = 'queued') = (${t.jobId} IS NOT NULL)
        AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
        AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);
