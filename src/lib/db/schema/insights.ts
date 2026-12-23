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

/**
 * Education layer, Phase 63 (ADR-0068): understanding evidence and teacher insights. Evidence is a record of what a
 * student did on one concept (a practice hand-in, a check the teacher rated, a delayed check, an observation), never a
 * label of the child. Insights are counts over that evidence, always shown with the evidence behind them; below the
 * institute's minimum the page says "not enough evidence yet". AI may suggest a rating; only a teacher's rating is
 * saved as evidence. Nothing here reaches a student or a parent.
 */
export const EVIDENCE_TYPES_63 = [
  "practice",
  "explanation_check",
  "application_check",
  "delayed_retention",
  "teacher_observation",
] as const;
export type EvidenceKind = (typeof EVIDENCE_TYPES_63)[number];
export const EVIDENCE_RESULTS = ["understood", "partly", "not_yet"] as const;
export type EvidenceResult = (typeof EVIDENCE_RESULTS)[number];
export const RETENTION_CHECK_STATUSES = ["due", "done", "cancelled"] as const;
export type RetentionCheckStatus = (typeof RETENTION_CHECK_STATUSES)[number];
export const SUMMARY_STATUSES = ["proposed", "confirmed", "dismissed"] as const;
export type SummaryStatus = (typeof SUMMARY_STATUSES)[number];
export const RECOMMENDATION_STATUSES = [
  "proposed",
  "accepted",
  "edited",
  "dismissed",
] as const;
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];
export const RECOMMENDATION_ACTIONS = [
  "reteach",
  "small_group",
  "extra_practice",
  "check_again",
] as const;
export type RecommendationAction = (typeof RECOMMENDATION_ACTIONS)[number];
export const INSIGHT_SOURCES = ["system", "teacher"] as const;
export type InsightSource = (typeof INSIGHT_SOURCES)[number];

/** Per-institute settings: the minimum evidence before any conclusion, and the delay of retention checks. */
export const insightSettings = pgTable(
  "insight_settings",
  {
    tenantId: tenantIdColumn().primaryKey(),
    minEvidence: integer("min_evidence").notNull().default(3),
    retentionCheckDays: integer("retention_check_days").notNull().default(14),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "insight_settings_values_valid",
      sql`${t.minEvidence} BETWEEN 2 AND 10 AND ${t.retentionCheckDays} BETWEEN 3 AND 90`,
    ),
  ],
);

/** What a teacher saw, in their own words, on a date. Kept as written; a mistake is withdrawn with a reason. */
export const teacherObservations = pgTable(
  "teacher_observations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    conceptId: uuid("concept_id"),
    observedOn: date("observed_on", { mode: "string" }).notNull(),
    note: text("note").notNull(),
    writtenByUserId: uuid("written_by_user_id")
      .notNull()
      .references(() => users.id),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => users.id),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawReason: text("withdraw_reason"),
    /** Phase 69: context the teacher adds, such as "worked on paper". */
    context: text("context").notNull().default(""),
    /** Phase 69: the observation this one corrects; the earlier one is withdrawn and stays in the history. */
    correctsObservationId: uuid("corrects_observation_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("teacher_observations_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "teacher_observations_corrects_fk",
      columns: [t.tenantId, t.correctsObservationId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      "teacher_observations_context_valid",
      sql`char_length(${t.context}) <= 200`,
    ),
    index("teacher_observations_enrollment_idx").on(t.tenantId, t.enrollmentId),
    foreignKey({
      name: "teacher_observations_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "teacher_observations_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "teacher_observations_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "teacher_observations_note_valid",
      sql`btrim(${t.note}) <> '' AND char_length(${t.note}) <= 600`,
    ),
    check(
      "teacher_observations_withdrawn_consistent",
      sql`(${t.withdrawnAt} IS NULL) = (${t.withdrawnByUserId} IS NULL) AND (${t.withdrawnAt} IS NULL) = (${t.withdrawReason} IS NULL)`,
    ),
  ],
);

/** A date by which a concept taught to a class or batch is checked again (made by the background job). */
export const retentionChecks = pgTable(
  "retention_checks",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    branchId: uuid("branch_id").notNull(),
    firstTaughtOn: date("first_taught_on", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: text("status")
      .$type<RetentionCheckStatus>()
      .notNull()
      .default("due"),
    closedByUserId: uuid("closed_by_user_id").references(() => users.id),
    closedAt: timestamptz("closed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("retention_checks_tenant_id_id_key").on(t.tenantId, t.id),
    unique("retention_checks_group_key")
      .on(t.tenantId, t.conceptId, t.sectionId, t.batchId)
      .nullsNotDistinct(),
    index("retention_checks_due_idx").on(t.tenantId, t.status, t.dueOn),
    foreignKey({
      name: "retention_checks_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "retention_checks_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "retention_checks_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "retention_checks_one_group",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "retention_checks_status_valid",
      sql`${t.status} IN ('due', 'done', 'cancelled') AND (${t.status} = 'due') = (${t.closedAt} IS NULL) AND (${t.closedAt} IS NULL) = (${t.closedByUserId} IS NULL) AND ${t.dueOn} > ${t.firstTaughtOn}`,
    ),
  ],
);

/**
 * One piece of evidence of what a student did on one concept. Practice evidence is written when an attempt is handed
 * in (one row per attempt, from the checked closed answers); every other kind carries the teacher who rated it. Never
 * changed; a wrong entry is withdrawn with a reason and then no longer counts.
 */
export const assessmentEvidence = pgTable(
  "assessment_evidence",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    evidenceType: text("evidence_type").$type<EvidenceKind>().notNull(),
    result: text("result").$type<EvidenceResult>().notNull(),
    attemptId: uuid("attempt_id"),
    questionIndex: integer("question_index"),
    observationId: uuid("observation_id"),
    retentionCheckId: uuid("retention_check_id"),
    /** Practice: counts of the checked answers ({understood, notYet, toReview}). Never the answers themselves. */
    detail: jsonb("detail")
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    note: text("note").notNull().default(""),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
    recordedAt: timestamptz("recorded_at").notNull().defaultNow(),
    withdrawnByUserId: uuid("withdrawn_by_user_id").references(() => users.id),
    withdrawnAt: timestamptz("withdrawn_at"),
    withdrawReason: text("withdraw_reason"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("assessment_evidence_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("assessment_evidence_practice_key")
      .on(t.tenantId, t.attemptId)
      .where(sql`${t.evidenceType} = 'practice'`),
    uniqueIndex("assessment_evidence_answer_key")
      .on(t.tenantId, t.attemptId, t.questionIndex)
      .where(sql`${t.questionIndex} IS NOT NULL AND ${t.withdrawnAt} IS NULL`),
    uniqueIndex("assessment_evidence_retention_key")
      .on(t.tenantId, t.retentionCheckId, t.enrollmentId)
      .where(
        sql`${t.retentionCheckId} IS NOT NULL AND ${t.withdrawnAt} IS NULL`,
      ),
    index("assessment_evidence_concept_idx").on(
      t.tenantId,
      t.conceptId,
      t.enrollmentId,
    ),
    index("assessment_evidence_enrollment_idx").on(t.tenantId, t.enrollmentId),
    foreignKey({
      name: "assessment_evidence_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "assessment_evidence_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "assessment_evidence_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "assessment_evidence_attempt_fk",
      columns: [t.tenantId, t.attemptId],
      foreignColumns: [studentAttempts.tenantId, studentAttempts.id],
    }),
    foreignKey({
      name: "assessment_evidence_observation_fk",
      columns: [t.tenantId, t.observationId],
      foreignColumns: [teacherObservations.tenantId, teacherObservations.id],
    }),
    foreignKey({
      name: "assessment_evidence_retention_fk",
      columns: [t.tenantId, t.retentionCheckId],
      foreignColumns: [retentionChecks.tenantId, retentionChecks.id],
    }),
    check(
      "assessment_evidence_type_valid",
      sql`${t.evidenceType} IN ('practice', 'explanation_check', 'application_check', 'delayed_retention', 'teacher_observation')`,
    ),
    check(
      "assessment_evidence_result_valid",
      sql`${t.result} IN ('understood', 'partly', 'not_yet')`,
    ),
    // Where each kind comes from: practice from a handed-in attempt (no person), the rest from a named teacher.
    check(
      "assessment_evidence_source_consistent",
      sql`CASE ${t.evidenceType}
        WHEN 'practice' THEN ${t.attemptId} IS NOT NULL AND ${t.questionIndex} IS NULL AND ${t.recordedByUserId} IS NULL
          AND ${t.observationId} IS NULL AND ${t.retentionCheckId} IS NULL
        WHEN 'delayed_retention' THEN ${t.retentionCheckId} IS NOT NULL AND ${t.recordedByUserId} IS NOT NULL
          AND ${t.attemptId} IS NULL AND ${t.observationId} IS NULL
        WHEN 'teacher_observation' THEN ${t.observationId} IS NOT NULL AND ${t.recordedByUserId} IS NOT NULL
          AND ${t.attemptId} IS NULL AND ${t.retentionCheckId} IS NULL
        ELSE ${t.recordedByUserId} IS NOT NULL AND (${t.attemptId} IS NULL) = (${t.questionIndex} IS NULL)
          AND ${t.observationId} IS NULL AND ${t.retentionCheckId} IS NULL
      END`,
    ),
    check(
      "assessment_evidence_text_valid",
      sql`char_length(${t.note}) <= 300 AND (${t.questionIndex} IS NULL OR ${t.questionIndex} BETWEEN 0 AND 19)
        AND jsonb_typeof(${t.detail}) = 'object' AND pg_column_size(${t.detail}) <= 1024`,
    ),
    check(
      "assessment_evidence_withdrawn_consistent",
      sql`(${t.withdrawnAt} IS NULL) = (${t.withdrawnByUserId} IS NULL) AND (${t.withdrawnAt} IS NULL) = (${t.withdrawReason} IS NULL)`,
    ),
  ],
);

/**
 * An AI suggestion for rating one open answer, shown to staff only. It is never evidence: the teacher's own rating is
 * saved in `assessment_evidence`. Erased with the attempt.
 */
export const ratingSuggestions = pgTable(
  "rating_suggestions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    attemptId: uuid("attempt_id").notNull(),
    questionIndex: integer("question_index").notNull(),
    suggestedResult: text("suggested_result").$type<EvidenceResult>().notNull(),
    reason: text("reason").notNull().default(""),
    askedByUserId: uuid("asked_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("rating_suggestions_answer_key").on(
      t.tenantId,
      t.attemptId,
      t.questionIndex,
    ),
    foreignKey({
      name: "rating_suggestions_attempt_fk",
      columns: [t.tenantId, t.attemptId],
      foreignColumns: [studentAttempts.tenantId, studentAttempts.id],
    }),
    check(
      "rating_suggestions_values_valid",
      sql`${t.suggestedResult} IN ('understood', 'partly', 'not_yet') AND char_length(${t.reason}) <= 300
        AND ${t.questionIndex} BETWEEN 0 AND 19`,
    ),
  ],
);

/**
 * A common mistake in a class or batch on one concept. The system proposes one when several children gave the same
 * answer that is not right yet to the same question; a teacher confirms (and may reword) or dismisses it, and a
 * dismissed pattern is never proposed again. Teachers can also write their own.
 */
export const misconceptionSummaries = pgTable(
  "misconception_summaries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    activityId: uuid("activity_id"),
    questionIndex: integer("question_index"),
    /** The normalised answer behind a proposal, or `teacher:<id>` for one a teacher wrote. */
    patternKey: text("pattern_key").notNull(),
    pattern: text("pattern").notNull(),
    supportingCount: integer("supporting_count").notNull(),
    source: text("source").$type<InsightSource>().notNull(),
    reviewStatus: text("review_status").$type<SummaryStatus>().notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("misconception_summaries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("misconception_summaries_pattern_key")
      .on(
        t.tenantId,
        t.conceptId,
        t.sectionId,
        t.batchId,
        t.activityId,
        t.questionIndex,
        t.patternKey,
      )
      .nullsNotDistinct(),
    foreignKey({
      name: "misconception_summaries_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "misconception_summaries_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "misconception_summaries_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "misconception_summaries_activity_fk",
      columns: [t.tenantId, t.activityId],
      foreignColumns: [learningActivities.tenantId, learningActivities.id],
    }),
    check(
      "misconception_summaries_one_group",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "misconception_summaries_values_valid",
      sql`${t.source} IN ('system', 'teacher') AND ${t.reviewStatus} IN ('proposed', 'confirmed', 'dismissed')
        AND btrim(${t.pattern}) <> '' AND char_length(${t.pattern}) <= 300 AND char_length(${t.patternKey}) BETWEEN 1 AND 250
        AND ${t.supportingCount} >= 0 AND (${t.reviewStatus} = 'proposed') = (${t.reviewedAt} IS NULL)
        AND (${t.reviewedAt} IS NULL) = (${t.reviewedByUserId} IS NULL)
        AND (${t.source} = 'teacher') = (${t.createdByUserId} IS NOT NULL)`,
    ),
  ],
);

/**
 * A suggested next step for a class or batch (or one child in it) on one concept, with the evidence behind it. Nothing
 * reaches a student or parent before a teacher accepts it; a decision is final, so a dismissed step stays dismissed.
 */
export const learningRecommendations = pgTable(
  "learning_recommendations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    /** Null for the whole class or batch. */
    enrollmentId: uuid("enrollment_id"),
    action: text("action").$type<RecommendationAction>().notNull(),
    suggestedText: text("suggested_text").notNull(),
    finalText: text("final_text"),
    evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull(),
    source: text("source").$type<InsightSource>().notNull(),
    status: text("status")
      .$type<RecommendationStatus>()
      .notNull()
      .default("proposed"),
    /** For system proposals: concept, group, child and action, so a decided step is never proposed again. */
    proposalKey: text("proposal_key").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("learning_recommendations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("learning_recommendations_proposal_key").on(
      t.tenantId,
      t.proposalKey,
    ),
    index("learning_recommendations_concept_idx").on(t.tenantId, t.conceptId),
    foreignKey({
      name: "learning_recommendations_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "learning_recommendations_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "learning_recommendations_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "learning_recommendations_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "learning_recommendations_one_group",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "learning_recommendations_values_valid",
      sql`${t.action} IN ('reteach', 'small_group', 'extra_practice', 'check_again')
        AND ${t.source} IN ('system', 'teacher')
        AND ${t.status} IN ('proposed', 'accepted', 'edited', 'dismissed')
        AND btrim(${t.suggestedText}) <> '' AND char_length(${t.suggestedText}) <= 400
        AND (${t.finalText} IS NULL OR (btrim(${t.finalText}) <> '' AND char_length(${t.finalText}) <= 400))
        AND (${t.status} = 'edited') = (${t.finalText} IS NOT NULL)
        AND (${t.status} = 'proposed') = (${t.reviewedAt} IS NULL)
        AND (${t.reviewedAt} IS NULL) = (${t.reviewedByUserId} IS NULL)
        AND (${t.source} = 'teacher') = (${t.createdByUserId} IS NOT NULL)
        AND jsonb_typeof(${t.evidenceIds}) = 'array' AND jsonb_array_length(${t.evidenceIds}) <= 50
        AND (${t.source} = 'teacher' OR jsonb_array_length(${t.evidenceIds}) >= 1)
        AND char_length(${t.proposalKey}) BETWEEN 1 AND 250`,
    ),
  ],
);

export type AssessmentEvidenceRow = typeof assessmentEvidence.$inferSelect;
