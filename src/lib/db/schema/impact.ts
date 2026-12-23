import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantMemberships } from "./access";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 65 (ADR-0070): the impact validation pilot. An evaluation fixes who it covers (classes and
 * batches, and for a comparison design the groups compared against) and what it measures before it starts; the numbers
 * come only from recorded data (computed by the system, or entered from a dated record such as the Phase 58 baseline,
 * with the source written down). Feedback forms are anonymous and shown only in groups above a minimum size. The
 * report says what improved, what did not and what is uncertain, and cannot be saved without "what did not improve".
 * Owner only.
 */
export const IMPACT_DESIGNS = ["before_after", "comparison"] as const;
export type ImpactDesign = (typeof IMPACT_DESIGNS)[number];
export const IMPACT_STATUSES = ["draft", "running", "reported"] as const;
export type ImpactStatus = (typeof IMPACT_STATUSES)[number];

/** Fixed measure keys; how each is worked out is in `src/modules/education/impact-measures.ts`. */
export const IMPACT_MEASURES = [
  "check_understood_share",
  "retention_understood_share",
  "lesson_records_per_week",
  "lesson_record_minutes",
  "parent_requests_per_week",
  "report_hours_per_week",
  "exam_average_percent",
  "teacher_concept_confidence",
  // Phase 73 (ADR-0078): continuity measures.
  "attendance_marking_minutes",
  "attendance_card_useful",
  "support_improved_share",
  "student_experience",
  "parent_update_delivered_share",
  "parent_update_useful",
  "support_requests_per_week",
  "running_cost_rupees",
] as const;
export type ImpactMeasure = (typeof IMPACT_MEASURES)[number];

export type ImpactCohort = {
  /** Timetable group keys (`section:<id>` / `batch:<id>`) in the pilot. */
  groups: string[];
  /** Comparison design only: groups compared against. */
  comparison: string[];
};

export const impactEvaluations = pgTable(
  "impact_evaluations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    title: text("title").notNull(),
    question: text("question").notNull(),
    design: text("design").$type<ImpactDesign>().notNull(),
    cohort: jsonb("cohort").$type<ImpactCohort>().notNull(),
    measures: jsonb("measures").$type<ImpactMeasure[]>().notNull(),
    baselineFrom: date("baseline_from", { mode: "string" }).notNull(),
    baselineTo: date("baseline_to", { mode: "string" }).notNull(),
    followUpFrom: date("follow_up_from", { mode: "string" }).notNull(),
    followUpTo: date("follow_up_to", { mode: "string" }).notNull(),
    status: text("status").$type<ImpactStatus>().notNull().default("draft"),
    startedAt: timestamptz("started_at"),
    /** Required in the same update that changes the cohort or measures after the start; the trigger logs and clears it. */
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
    unique("impact_evaluations_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "impact_evaluations_values_valid",
      sql`${t.design} IN ('before_after', 'comparison')
        AND ${t.status} IN ('draft', 'running', 'reported')
        AND btrim(${t.title}) <> '' AND char_length(${t.title}) <= 120
        AND btrim(${t.question}) <> '' AND char_length(${t.question}) <= 500
        AND jsonb_typeof(${t.cohort}) = 'object'
        AND jsonb_typeof(${t.cohort} -> 'groups') = 'array' AND jsonb_array_length(${t.cohort} -> 'groups') BETWEEN 1 AND 50
        AND jsonb_typeof(${t.cohort} -> 'comparison') = 'array' AND jsonb_array_length(${t.cohort} -> 'comparison') <= 50
        AND ((${t.design} = 'comparison') = (jsonb_array_length(${t.cohort} -> 'comparison') > 0))
        AND jsonb_typeof(${t.measures}) = 'array' AND jsonb_array_length(${t.measures}) BETWEEN 1 AND 16
        AND ${t.baselineFrom} <= ${t.baselineTo}
        AND ${t.followUpFrom} <= ${t.followUpTo}
        AND (${t.design} = 'comparison' OR ${t.baselineTo} < ${t.followUpFrom})
        AND (${t.status} = 'draft') = (${t.startedAt} IS NULL)
        AND (${t.changeReason} IS NULL OR char_length(${t.changeReason}) BETWEEN 1 AND 300)`,
    ),
  ],
);

/** The cohort and measures before each change made after the start, with the reason. Written by the database. */
export const impactEvaluationChanges = pgTable(
  "impact_evaluation_changes",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    evaluationId: uuid("evaluation_id").notNull(),
    oldCohort: jsonb("old_cohort").$type<ImpactCohort>().notNull(),
    oldMeasures: jsonb("old_measures").$type<ImpactMeasure[]>().notNull(),
    reason: text("reason").notNull(),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    changedAt: timestamptz("changed_at").notNull().defaultNow(),
  },
  (t) => [
    index("impact_evaluation_changes_evaluation_idx").on(
      t.tenantId,
      t.evaluationId,
    ),
    foreignKey({
      name: "impact_evaluation_changes_evaluation_fk",
      columns: [t.tenantId, t.evaluationId],
      foreignColumns: [impactEvaluations.tenantId, impactEvaluations.id],
    }),
  ],
);

export const IMPACT_PHASES = ["baseline", "follow_up"] as const;
export type ImpactPhase = (typeof IMPACT_PHASES)[number];
export const IMPACT_ARMS = ["pilot", "comparison"] as const;
export type ImpactArm = (typeof IMPACT_ARMS)[number];

/**
 * One number for one measure, phase and arm. `source` says where it came from: `computed:<measure>` when the system
 * worked it out from its own records, or `entered: <the dated record>` when the owner typed it in from one. Never
 * changed or deleted; a newer number for the same slot supersedes the older one, which stays.
 */
export const impactMeasurements = pgTable(
  "impact_measurements",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    evaluationId: uuid("evaluation_id").notNull(),
    measure: text("measure").$type<ImpactMeasure>().notNull(),
    phase: text("phase").$type<ImpactPhase>().notNull(),
    arm: text("arm").$type<ImpactArm>().notNull().default("pilot"),
    value: numeric("value", { precision: 12, scale: 2 }),
    /** How many pieces of data the value rests on (null for an entered number without one). */
    sampleSize: integer("sample_size"),
    /** Why there is no value: not enough data, or a group too small to show. */
    missingReason: text("missing_reason"),
    source: text("source").notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamptz("recorded_at").notNull().defaultNow(),
    supersededAt: timestamptz("superseded_at"),
  },
  (t) => [
    uniqueIndex("impact_measurements_current_key")
      .on(t.tenantId, t.evaluationId, t.measure, t.phase, t.arm)
      .where(sql`${t.supersededAt} IS NULL`),
    foreignKey({
      name: "impact_measurements_evaluation_fk",
      columns: [t.tenantId, t.evaluationId],
      foreignColumns: [impactEvaluations.tenantId, impactEvaluations.id],
    }),
    check(
      "impact_measurements_values_valid",
      sql`${t.phase} IN ('baseline', 'follow_up') AND ${t.arm} IN ('pilot', 'comparison')
        AND ${t.measure} IN (${sql.raw(IMPACT_MEASURES.map((m) => `'${m}'`).join(", "))})
        AND (${t.value} IS NULL) = (${t.missingReason} IS NOT NULL)
        AND (${t.missingReason} IS NULL OR ${t.missingReason} IN ('no_data', 'too_few'))
        AND (${t.sampleSize} IS NULL OR ${t.sampleSize} >= 0)
        AND (${t.source} ~ '^computed:[a-z_]+$' OR (${t.source} LIKE 'entered: %' AND char_length(${t.source}) BETWEEN 10 AND 300))`,
    ),
  ],
);

export const IMPACT_AUDIENCES = ["teacher", "student"] as const;
export type ImpactAudience = (typeof IMPACT_AUDIENCES)[number];
export const IMPACT_FORM_STATUSES = ["open", "closed"] as const;
export type ImpactFormStatus = (typeof IMPACT_FORM_STATUSES)[number];

/** A short fixed feedback form for teachers or students in the pilot, for one phase. */
export const impactFeedbackForms = pgTable(
  "impact_feedback_forms",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    evaluationId: uuid("evaluation_id").notNull(),
    audience: text("audience").$type<ImpactAudience>().notNull(),
    phase: text("phase").$type<ImpactPhase>().notNull(),
    status: text("status").$type<ImpactFormStatus>().notNull().default("open"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    closedAt: timestamptz("closed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("impact_feedback_forms_tenant_id_id_key").on(t.tenantId, t.id),
    unique("impact_feedback_forms_key").on(
      t.tenantId,
      t.evaluationId,
      t.audience,
      t.phase,
    ),
    foreignKey({
      name: "impact_feedback_forms_evaluation_fk",
      columns: [t.tenantId, t.evaluationId],
      foreignColumns: [impactEvaluations.tenantId, impactEvaluations.id],
    }),
    check(
      "impact_feedback_forms_values_valid",
      sql`${t.audience} IN ('teacher', 'student') AND ${t.phase} IN ('baseline', 'follow_up')
        AND ${t.status} IN ('open', 'closed') AND (${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * One anonymous answer to a form. `respondent_key` is a one-way hash of the form and the person, so nobody answers
 * twice and nobody can be found from it; `group_key` is the class or batch (students) or the branch (teachers), used
 * only to group answers. Never changed or deleted.
 */
export const impactFeedbackResponses = pgTable(
  "impact_feedback_responses",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    formId: uuid("form_id").notNull(),
    respondentKey: text("respondent_key").notNull(),
    groupKey: text("group_key").notNull(),
    /** Scale answers 1 to 5, by question number. */
    answers: jsonb("answers").$type<number[]>().notNull(),
    comment: text("comment"),
    submittedAt: timestamptz("submitted_at").notNull().defaultNow(),
  },
  (t) => [
    unique("impact_feedback_responses_respondent_key").on(
      t.tenantId,
      t.formId,
      t.respondentKey,
    ),
    index("impact_feedback_responses_form_idx").on(t.tenantId, t.formId),
    foreignKey({
      name: "impact_feedback_responses_form_fk",
      columns: [t.tenantId, t.formId],
      foreignColumns: [impactFeedbackForms.tenantId, impactFeedbackForms.id],
    }),
    check(
      "impact_feedback_responses_values_valid",
      sql`${t.respondentKey} ~ '^[0-9a-f]{64}$'
        AND ${t.groupKey} ~ '^(section|batch|branch):[0-9a-f-]{36}$'
        AND jsonb_typeof(${t.answers}) = 'array' AND jsonb_array_length(${t.answers}) BETWEEN 1 AND 10
        AND (${t.comment} IS NULL OR (btrim(${t.comment}) <> '' AND char_length(${t.comment}) <= 300))`,
    ),
  ],
);

export const IMPACT_REPORT_STATUSES = ["draft", "final"] as const;
export type ImpactReportStatus = (typeof IMPACT_REPORT_STATUSES)[number];

/**
 * The honest report. `numbers` is a copy of the measurements, reliability review and feedback summaries it was written
 * from, taken when the report is made. "What did not improve" and "known limits" may not be empty. A final report never
 * changes.
 */
export const impactReports = pgTable(
  "impact_reports",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    evaluationId: uuid("evaluation_id").notNull(),
    numbers: jsonb("numbers").$type<Record<string, unknown>>().notNull(),
    improved: text("improved").notNull(),
    notImproved: text("not_improved").notNull(),
    uncertain: text("uncertain").notNull(),
    limits: text("limits").notNull(),
    status: text("status")
      .$type<ImpactReportStatus>()
      .notNull()
      .default("draft"),
    finalisedAt: timestamptz("finalised_at"),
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
    unique("impact_reports_tenant_id_id_key").on(t.tenantId, t.id),
    unique("impact_reports_evaluation_key").on(t.tenantId, t.evaluationId),
    foreignKey({
      name: "impact_reports_evaluation_fk",
      columns: [t.tenantId, t.evaluationId],
      foreignColumns: [impactEvaluations.tenantId, impactEvaluations.id],
    }),
    check(
      "impact_reports_not_improved_required",
      sql`btrim(${t.notImproved}) <> ''`,
    ),
    check(
      "impact_reports_values_valid",
      sql`btrim(${t.limits}) <> ''
        AND char_length(${t.improved}) <= 4000 AND char_length(${t.notImproved}) <= 4000
        AND char_length(${t.uncertain}) <= 4000 AND char_length(${t.limits}) <= 4000
        AND jsonb_typeof(${t.numbers}) = 'object' AND pg_column_size(${t.numbers}) <= 65536
        AND ${t.status} IN ('draft', 'final') AND (${t.status} = 'final') = (${t.finalisedAt} IS NOT NULL)`,
    ),
  ],
);

export const IMPROVEMENT_ITEM_STATUSES = ["open", "done", "dropped"] as const;
export type ImprovementItemStatus = (typeof IMPROVEMENT_ITEM_STATUSES)[number];

/** One line of the improvement plan made from a report: what, who owns it, by when. */
export const improvementPlanItems = pgTable(
  "improvement_plan_items",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    reportId: uuid("report_id").notNull(),
    title: text("title").notNull(),
    ownerMembershipId: uuid("owner_membership_id").notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: text("status")
      .$type<ImprovementItemStatus>()
      .notNull()
      .default("open"),
    note: text("note"),
    closedAt: timestamptz("closed_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    index("improvement_plan_items_report_idx").on(t.tenantId, t.reportId),
    foreignKey({
      name: "improvement_plan_items_report_fk",
      columns: [t.tenantId, t.reportId],
      foreignColumns: [impactReports.tenantId, impactReports.id],
    }),
    foreignKey({
      name: "improvement_plan_items_owner_fk",
      columns: [t.tenantId, t.ownerMembershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    check(
      "improvement_plan_items_values_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 200
        AND ${t.status} IN ('open', 'done', 'dropped')
        AND (${t.status} = 'open') = (${t.closedAt} IS NULL)
        AND (${t.note} IS NULL OR char_length(${t.note}) <= 500)`,
    ),
  ],
);
