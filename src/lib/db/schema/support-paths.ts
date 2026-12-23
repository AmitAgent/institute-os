import { sql } from "drizzle-orm";
import {
  boolean,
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
import { concepts } from "./lessons";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Adaptive support, Phase 71 (ADR-0076). A support path is a teacher-authored, teacher-reviewed sequence of steps for
 * one concept, each pointing at an approved activity of the concept or one of its prerequisites. Suggestions apply a
 * path to one student from their recorded evidence; a teacher accepts, edits or rejects each one, and only then may it
 * reach the student. Nothing here can touch marks, results, promotion, placement or discipline.
 */
export const SUPPORT_STEP_KINDS = [
  "check_prerequisite",
  "concrete_example",
  "worked_example",
  "similar_less_support",
  "unfamiliar_application",
] as const;
export type SupportStepKind = (typeof SUPPORT_STEP_KINDS)[number];

export const SUPPORT_PATH_STATUSES = ["draft", "reviewed", "archived"] as const;
export type SupportPathStatus = (typeof SUPPORT_PATH_STATUSES)[number];

/** What else could explain a wrong answer, listed before any path is suggested. */
export const OTHER_EXPLANATIONS = [
  "language",
  "wording",
  "access",
  "task_design",
] as const;
export type OtherExplanation = (typeof OTHER_EXPLANATIONS)[number];

export const SUGGESTION_STATUSES = [
  "proposed",
  "accepted",
  "edited",
  "rejected",
] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];
export const SUGGESTION_DIRECTIONS = ["support", "challenge"] as const;
export type SuggestionDirection = (typeof SUGGESTION_DIRECTIONS)[number];
export const SUGGESTION_OUTCOMES = ["improved", "not_yet"] as const;
export type SuggestionOutcome = (typeof SUGGESTION_OUTCOMES)[number];

export const supportPaths = pgTable(
  "support_paths",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    status: text("status")
      .$type<SupportPathStatus>()
      .notNull()
      .default("draft"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("support_paths_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("support_paths_live_key")
      .on(t.tenantId, t.conceptId)
      .where(sql`${t.status} <> 'archived'`),
    foreignKey({
      name: "support_paths_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "support_paths_status_valid",
      sql`${t.status} IN (${list(SUPPORT_PATH_STATUSES)})
        AND (${t.status} = 'draft') = (${t.reviewedAt} IS NULL)
        AND (${t.reviewedAt} IS NULL) = (${t.reviewedByUserId} IS NULL)
        AND (${t.status} = 'archived') = (${t.archivedAt} IS NOT NULL)`,
    ),
  ],
);

export const supportPathSteps = pgTable(
  "support_path_steps",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    pathId: uuid("path_id").notNull(),
    position: integer("position").notNull(),
    kind: text("kind").$type<SupportStepKind>().notNull(),
    activityId: uuid("activity_id").notNull(),
    /** For the teacher: how to use this step. AI may draft it; it counts once the path is reviewed. */
    guidance: text("guidance").notNull().default(""),
    guidanceFromAi: boolean("guidance_from_ai").notNull().default(false),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("support_path_steps_tenant_id_id_key").on(t.tenantId, t.id),
    unique("support_path_steps_position_key").on(
      t.tenantId,
      t.pathId,
      t.position,
    ),
    foreignKey({
      name: "support_path_steps_path_fk",
      columns: [t.tenantId, t.pathId],
      foreignColumns: [supportPaths.tenantId, supportPaths.id],
    }),
    foreignKey({
      name: "support_path_steps_activity_fk",
      columns: [t.tenantId, t.activityId],
      foreignColumns: [learningActivities.tenantId, learningActivities.id],
    }),
    check(
      "support_path_steps_values_valid",
      sql`${t.kind} IN (${list(SUPPORT_STEP_KINDS)})
        AND ${t.position} BETWEEN 1 AND 10
        AND char_length(${t.guidance}) <= 400`,
    ),
  ],
);

export const supportSuggestions = pgTable(
  "support_suggestions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    pathId: uuid("path_id").notNull(),
    stepId: uuid("step_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    direction: text("direction").$type<SuggestionDirection>().notNull(),
    /** The evidence the suggestion rests on (assessment_evidence ids), newest first. */
    evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull(),
    reasoning: text("reasoning").notNull(),
    /** What else could explain the answers, always listed with the suggestion. */
    alternatives: jsonb("alternatives")
      .$type<OtherExplanation[]>()
      .notNull()
      .default(sql`'["language", "wording", "access", "task_design"]'::jsonb`),
    /** Set when the teacher decides the cause was one of the alternatives, not the concept. */
    otherReason: text("other_reason").$type<OtherExplanation>(),
    status: text("status")
      .$type<SuggestionStatus>()
      .notNull()
      .default("proposed"),
    /** Edited: the step the teacher chose instead. */
    finalStepId: uuid("final_step_id"),
    teacherNote: text("teacher_note"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    outcome: text("outcome").$type<SuggestionOutcome>(),
    outcomeCheckedAt: timestamptz("outcome_checked_at"),
    proposalKey: text("proposal_key").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("support_suggestions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("support_suggestions_proposal_key").on(t.tenantId, t.proposalKey),
    index("support_suggestions_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
      t.conceptId,
    ),
    foreignKey({
      name: "support_suggestions_path_fk",
      columns: [t.tenantId, t.pathId],
      foreignColumns: [supportPaths.tenantId, supportPaths.id],
    }),
    foreignKey({
      name: "support_suggestions_step_fk",
      columns: [t.tenantId, t.stepId],
      foreignColumns: [supportPathSteps.tenantId, supportPathSteps.id],
    }),
    foreignKey({
      name: "support_suggestions_final_step_fk",
      columns: [t.tenantId, t.finalStepId],
      foreignColumns: [supportPathSteps.tenantId, supportPathSteps.id],
    }),
    foreignKey({
      name: "support_suggestions_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "support_suggestions_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "support_suggestions_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "support_suggestions_values_valid",
      sql`${t.direction} IN (${list(SUGGESTION_DIRECTIONS)})
        AND ${t.status} IN (${list(SUGGESTION_STATUSES)})
        AND (${t.otherReason} IS NULL OR ${t.otherReason} IN (${list(OTHER_EXPLANATIONS)}))
        AND (${t.outcome} IS NULL OR ${t.outcome} IN (${list(SUGGESTION_OUTCOMES)}))
        AND jsonb_typeof(${t.evidenceIds}) = 'array' AND jsonb_array_length(${t.evidenceIds}) BETWEEN 1 AND 20
        AND btrim(${t.reasoning}) <> '' AND char_length(${t.reasoning}) <= 600
        AND (${t.teacherNote} IS NULL OR char_length(${t.teacherNote}) <= 300)
        AND (${t.status} = 'proposed') = (${t.decidedAt} IS NULL)
        AND (${t.decidedAt} IS NULL) = (${t.decidedByUserId} IS NULL)
        AND (${t.status} = 'edited') = (${t.finalStepId} IS NOT NULL)
        AND (${t.outcome} IS NULL OR ${t.status} IN ('accepted', 'edited'))
        AND (${t.outcome} IS NULL) = (${t.outcomeCheckedAt} IS NULL)
        AND char_length(${t.proposalKey}) BETWEEN 1 AND 250`,
    ),
  ],
);
