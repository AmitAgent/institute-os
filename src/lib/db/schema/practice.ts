import { sql } from "drizzle-orm";
import {
  check,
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
import { learningActivities } from "./activities";
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 62 (ADR-0067): what a student did with a published learning activity. An attempt is the
 * record of what was done (answers, hints asked for, who was signed in); it never labels the child. Feedback shown to
 * a child comes only from the activity's reviewed text, a teacher, or the fixed encouragement bank.
 */
export const ATTEMPT_SOURCES = [
  "student",
  "guardian_helped",
  "teacher_entered",
] as const;
export type AttemptSource = (typeof ATTEMPT_SOURCES)[number];
export const ATTEMPT_STATUSES = ["in_progress", "submitted"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
/** `understood`: matches the expected answer. `not_yet`: does not match yet. `teacher_to_review`: open answer. */
export const ATTEMPT_OUTCOMES = [
  "understood",
  "not_yet",
  "teacher_to_review",
] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
export const FEEDBACK_SOURCES = [
  "reviewed_activity",
  "teacher_written",
  "encouragement_bank",
] as const;
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];

export const studentAttempts = pgTable(
  "student_attempts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    source: text("source").$type<AttemptSource>().notNull(),
    status: text("status")
      .$type<AttemptStatus>()
      .notNull()
      .default("in_progress"),
    /** One text per question, in the activity's question order; "" until answered. */
    responses: jsonb("responses").$type<string[]>().notNull(),
    /** The question the student is on (resume after a dropped connection). */
    currentIndex: integer("current_index").notNull().default(0),
    /** Question numbers (0-based) whose hint was asked for. */
    hintsShown: jsonb("hints_shown")
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Who was signed in: the student, the guardian, or the teacher who typed the answers. */
    loggedInUserId: uuid("logged_in_user_id")
      .notNull()
      .references(() => users.id),
    idempotencyKey: text("idempotency_key").notNull(),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    submittedAt: timestamptz("submitted_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("student_attempts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("student_attempts_idempotency_key").on(
      t.tenantId,
      t.enrollmentId,
      t.activityId,
      t.idempotencyKey,
    ),
    // One open attempt per student, enrollment and activity: a retry or a second tab resumes it. A teacher typing in a
    // printed worksheet opens and hands in its attempt in one transaction and never blocks the student's own.
    uniqueIndex("student_attempts_one_open_key")
      .on(t.tenantId, t.enrollmentId, t.activityId)
      .where(
        sql`${t.status} = 'in_progress' AND ${t.source} <> 'teacher_entered'`,
      ),
    index("student_attempts_student_idx").on(t.tenantId, t.studentId),
    index("student_attempts_activity_idx").on(t.tenantId, t.activityId),
    foreignKey({
      name: "student_attempts_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_attempts_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "student_attempts_activity_fk",
      columns: [t.tenantId, t.activityId],
      foreignColumns: [learningActivities.tenantId, learningActivities.id],
    }),
    check(
      "student_attempts_source_valid",
      sql`${t.source} IN ('student', 'guardian_helped', 'teacher_entered')`,
    ),
    check(
      "student_attempts_status_valid",
      sql`${t.status} IN ('in_progress', 'submitted')`,
    ),
    check(
      "student_attempts_responses_valid",
      sql`jsonb_typeof(${t.responses}) = 'array' AND jsonb_array_length(${t.responses}) BETWEEN 1 AND 20 AND pg_column_size(${t.responses}) <= 32768`,
    ),
    check(
      "student_attempts_hints_valid",
      sql`jsonb_typeof(${t.hintsShown}) = 'array' AND jsonb_array_length(${t.hintsShown}) <= 20`,
    ),
    check(
      "student_attempts_index_valid",
      sql`${t.currentIndex} >= 0 AND ${t.currentIndex} < 20`,
    ),
    check(
      "student_attempts_key_valid",
      sql`char_length(${t.idempotencyKey}) BETWEEN 8 AND 100`,
    ),
    check(
      "student_attempts_submitted_consistent",
      sql`(${t.status} = 'submitted') = (${t.submittedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Feedback on an attempt. The text is always copied from the activity's reviewed feedback, written by a teacher, or
 * taken from the fixed encouragement bank: never free AI text to a child. `question_index` is null for feedback on
 * the whole attempt (a teacher's comment, an encouragement line).
 */
export const attemptFeedback = pgTable(
  "attempt_feedback",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    attemptId: uuid("attempt_id").notNull(),
    questionIndex: integer("question_index"),
    outcome: text("outcome").$type<AttemptOutcome>(),
    feedbackText: text("feedback_text").notNull(),
    feedbackSource: text("feedback_source").$type<FeedbackSource>().notNull(),
    writtenByUserId: uuid("written_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("attempt_feedback_tenant_id_id_key").on(t.tenantId, t.id),
    unique("attempt_feedback_slot_key")
      .on(t.tenantId, t.attemptId, t.questionIndex, t.feedbackSource)
      .nullsNotDistinct(),
    index("attempt_feedback_attempt_idx").on(t.tenantId, t.attemptId),
    foreignKey({
      name: "attempt_feedback_attempt_fk",
      columns: [t.tenantId, t.attemptId],
      foreignColumns: [studentAttempts.tenantId, studentAttempts.id],
    }),
    check(
      "attempt_feedback_source_valid",
      sql`${t.feedbackSource} IN ('reviewed_activity', 'teacher_written', 'encouragement_bank')`,
    ),
    check(
      "attempt_feedback_outcome_valid",
      sql`${t.outcome} IS NULL OR ${t.outcome} IN ('understood', 'not_yet', 'teacher_to_review')`,
    ),
    check(
      "attempt_feedback_text_valid",
      sql`btrim(${t.feedbackText}) <> '' AND char_length(${t.feedbackText}) <= 600`,
    ),
    check(
      "attempt_feedback_index_valid",
      sql`${t.questionIndex} IS NULL OR (${t.questionIndex} >= 0 AND ${t.questionIndex} < 20)`,
    ),
    // A teacher's words carry the teacher; the other two sources never name a person.
    check(
      "attempt_feedback_writer_consistent",
      sql`(${t.feedbackSource} = 'teacher_written') = (${t.writtenByUserId} IS NOT NULL)`,
    ),
  ],
);

/** Per-institute practice settings: how long attempts are kept (null = until the student's record is erased). */
export const practiceSettings = pgTable(
  "practice_settings",
  {
    tenantId: tenantIdColumn().primaryKey(),
    retentionMonths: integer("retention_months"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "practice_settings_retention_valid",
      sql`${t.retentionMonths} IS NULL OR ${t.retentionMonths} BETWEEN 1 AND 120`,
    ),
  ],
);
