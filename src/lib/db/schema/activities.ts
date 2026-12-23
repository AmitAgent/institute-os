import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections } from "./academics";
import { coachingBatches } from "./coaching";
import { learningObjectives } from "./curriculum";
import { users } from "./identity";
import { concepts, type ContentSource, type LessonLanguage } from "./lessons";
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 61 (ADR-0066): learning activities a teacher reviewed. An activity belongs to one concept
 * (optionally one of its objectives) and one age band. It reaches students only once a teacher approved it and
 * published it to classes or batches of that band; then it is frozen (database trigger) and only archived.
 */
export const ACTIVITY_TYPES = [
  "explanation",
  "worked_example",
  "guided_practice",
  "question_set",
  "visual",
  "offline_worksheet",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
/** Phase 72: the paper route every activity has unless the teacher writes a better one. */
export const OFFLINE_DEFAULT =
  "Ask your teacher for this on paper: write or draw your answers and show them to your teacher.";
export const QUESTION_TYPES = [
  "true_false",
  "multiple_choice",
  "fill_blank",
  "short_answer",
  "worked_problem",
  "long_answer",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const ACTIVITY_STATUSES = [
  "draft",
  "teacher_approved",
  "published",
  "archived",
] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

/** An institute's age bands (for example primary, middle, secondary, senior secondary). Archived, never deleted. */
export const ageBands = pgTable(
  "age_bands",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    minAge: integer("min_age").notNull(),
    maxAge: integer("max_age").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("age_bands_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("age_bands_name_key").on(t.tenantId, sql`lower(${t.name})`),
    check(
      "age_bands_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 60`,
    ),
    check(
      "age_bands_ages_valid",
      sql`${t.minAge} >= 3 AND ${t.maxAge} <= 25 AND ${t.minAge} <= ${t.maxAge}`,
    ),
  ],
);

/** Which question types an age band allows: configuration, not code. A row per allowed type. */
export const ageBandQuestionTypes = pgTable(
  "age_band_question_types",
  {
    tenantId: tenantIdColumn(),
    bandId: uuid("band_id").notNull(),
    questionType: text("question_type").$type<QuestionType>().notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.bandId, t.questionType] }),
    foreignKey({
      name: "age_band_question_types_band_fk",
      columns: [t.tenantId, t.bandId],
      foreignColumns: [ageBands.tenantId, ageBands.id],
    }),
    check(
      "age_band_question_types_type_valid",
      sql`${t.questionType} IN ('true_false', 'multiple_choice', 'fill_blank', 'short_answer', 'worked_problem', 'long_answer')`,
    ),
  ],
);

/** The age band of one class section or coaching batch. */
export const groupAgeBands = pgTable(
  "group_age_bands",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    bandId: uuid("band_id").notNull(),
    setByUserId: uuid("set_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("group_age_bands_group_key")
      .on(t.tenantId, t.sectionId, t.batchId)
      .nullsNotDistinct(),
    foreignKey({
      name: "group_age_bands_band_fk",
      columns: [t.tenantId, t.bandId],
      foreignColumns: [ageBands.tenantId, ageBands.id],
    }),
    foreignKey({
      name: "group_age_bands_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "group_age_bands_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "group_age_bands_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
  ],
);

/** A reusable starting point for one activity type, in the plain-text authoring format. Archived, never deleted. */
export const activityTemplates = pgTable(
  "activity_templates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    type: text("type").$type<ActivityType>().notNull(),
    name: text("name").notNull(),
    body: text("body").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("activity_templates_tenant_id_id_key").on(t.tenantId, t.id),
    index("activity_templates_type_idx").on(t.tenantId, t.type),
    check(
      "activity_templates_type_valid",
      sql`${t.type} IN ('explanation', 'worked_example', 'guided_practice', 'question_set', 'visual', 'offline_worksheet')`,
    ),
    check(
      "activity_templates_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 100`,
    ),
    check(
      "activity_templates_body_valid",
      sql`btrim(${t.body}) <> '' AND char_length(${t.body}) <= 12000`,
    ),
  ],
);

/**
 * One learning activity. `content` is validated against the type's schema by the service; the database checks its
 * shape and size. `sources` lists the inputs it was drafted from (concept, objectives, references), so every AI
 * statement can be traced. Published only from `teacher_approved`; frozen once published.
 */
export const learningActivities = pgTable(
  "learning_activities",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    objectiveId: uuid("objective_id"),
    branchProgramId: uuid("branch_program_id").notNull(),
    type: text("type").$type<ActivityType>().notNull(),
    bandId: uuid("band_id").notNull(),
    language: text("language").$type<LessonLanguage>().notNull(),
    title: text("title").notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    sources: jsonb("sources")
      .$type<{ kind: string; id: string; label: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    source: text("source").$type<ContentSource>().notNull(),
    templateId: uuid("template_id"),
    status: text("status").$type<ActivityStatus>().notNull().default("draft"),
    /** Set when AI drafted it and nobody has edited or approved it yet. */
    unreviewed: boolean("unreviewed").notNull().default(false),
    /**
     * Phase 72: how to do it without a screen (paper, objects, talking with the teacher). Every activity has one; the
     * default is a plain paper route, and teachers may write a better one.
     */
    offlineAlternative: text("offline_alternative")
      .notNull()
      .default(OFFLINE_DEFAULT),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id),
    publishedAt: timestamptz("published_at"),
    archivedByUserId: uuid("archived_by_user_id").references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("learning_activities_tenant_id_id_key").on(t.tenantId, t.id),
    unique("learning_activities_tenant_id_band_key").on(
      t.tenantId,
      t.id,
      t.bandId,
      t.branchProgramId,
    ),
    index("learning_activities_concept_idx").on(t.tenantId, t.conceptId),
    index("learning_activities_status_idx").on(t.tenantId, t.status),
    foreignKey({
      name: "learning_activities_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "learning_activities_objective_fk",
      columns: [t.tenantId, t.objectiveId, t.conceptId],
      foreignColumns: [
        learningObjectives.tenantId,
        learningObjectives.id,
        learningObjectives.conceptId,
      ],
    }),
    foreignKey({
      name: "learning_activities_band_fk",
      columns: [t.tenantId, t.bandId],
      foreignColumns: [ageBands.tenantId, ageBands.id],
    }),
    foreignKey({
      name: "learning_activities_template_fk",
      columns: [t.tenantId, t.templateId],
      foreignColumns: [activityTemplates.tenantId, activityTemplates.id],
    }),
    foreignKey({
      name: "learning_activities_program_fk",
      columns: [t.tenantId, t.branchProgramId],
      foreignColumns: [branchPrograms.tenantId, branchPrograms.id],
    }),
    check(
      "learning_activities_type_valid",
      sql`${t.type} IN ('explanation', 'worked_example', 'guided_practice', 'question_set', 'visual', 'offline_worksheet')`,
    ),
    check(
      "learning_activities_language_valid",
      sql`${t.language} IN ('en', 'hi', 'hinglish')`,
    ),
    check(
      "learning_activities_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check(
      "learning_activities_content_valid",
      sql`jsonb_typeof(${t.content}) = 'object' AND pg_column_size(${t.content}) <= 65536
        AND jsonb_typeof(${t.sources}) = 'array' AND jsonb_array_length(${t.sources}) <= 30`,
    ),
    check(
      "learning_activities_offline_valid",
      sql`btrim(${t.offlineAlternative}) <> '' AND char_length(${t.offlineAlternative}) <= 400`,
    ),
    check(
      "learning_activities_source_valid",
      sql`${t.source} IN ('teacher', 'ai_draft')`,
    ),
    check(
      "learning_activities_status_valid",
      sql`${t.status} IN ('draft', 'teacher_approved', 'published', 'archived')`,
    ),
    check(
      "learning_activities_review_consistent",
      sql`(${t.reviewedByUserId} IS NULL) = (${t.reviewedAt} IS NULL)
        AND (${t.status} IN ('teacher_approved', 'published')) <= (${t.reviewedAt} IS NOT NULL)
        AND NOT (${t.unreviewed} AND ${t.status} IN ('teacher_approved', 'published'))
        AND (${t.publishedByUserId} IS NULL) = (${t.publishedAt} IS NULL)
        AND (${t.status} = 'published') <= (${t.publishedAt} IS NOT NULL)
        AND (${t.status} = 'archived') = (${t.archivedAt} IS NOT NULL)
        AND (${t.archivedByUserId} IS NULL) = (${t.archivedAt} IS NULL)`,
    ),
  ],
);

/**
 * Who a published activity is for: one section or batch of the activity's branch-program whose age band is the
 * activity's (database trigger). Added and removed only before publishing; never changed.
 */
export const activityAssignments = pgTable(
  "activity_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    activityId: uuid("activity_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("activity_assignments_target_key")
      .on(t.tenantId, t.activityId, t.sectionId, t.batchId)
      .nullsNotDistinct(),
    index("activity_assignments_section_idx").on(t.tenantId, t.sectionId),
    index("activity_assignments_batch_idx").on(t.tenantId, t.batchId),
    foreignKey({
      name: "activity_assignments_activity_fk",
      columns: [t.tenantId, t.activityId],
      foreignColumns: [learningActivities.tenantId, learningActivities.id],
    }),
    foreignKey({
      name: "activity_assignments_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "activity_assignments_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "activity_assignments_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
  ],
);

export type AgeBandRow = typeof ageBands.$inferSelect;
export type LearningActivityRow = typeof learningActivities.$inferSelect;
