import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections, subjects } from "./academics";
import { coachingBatches } from "./coaching";
import { users } from "./identity";
import { staff } from "./staff";
import { tenantIdColumn, tenants } from "./tenancy";
import { syllabusUnits, timetableSlots } from "./timetable";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 59 (ADR-0064): the teacher's daily lesson record.
 *
 * Official record and AI suggestion stay apart: a lesson concept says where it came from (`source` teacher or
 * ai_draft) and whether a teacher reviewed it; a record is confirmed only when no concept waits for review, and only
 * reviewed concepts reach the institute's concept list. Nothing here writes `lesson_progress`: the teacher's explicit
 * tick calls the existing syllabus service.
 */
export const LESSON_LANGUAGES = ["en", "hi", "hinglish"] as const;
export type LessonLanguage = (typeof LESSON_LANGUAGES)[number];
export const LESSON_RECORD_STATUSES = [
  "draft",
  "confirmed",
  "corrected",
] as const;
export type LessonRecordStatus = (typeof LESSON_RECORD_STATUSES)[number];
export const CONTENT_SOURCES = ["teacher", "ai_draft"] as const;
export type ContentSource = (typeof CONTENT_SOURCES)[number];
export const CONCEPT_REVIEW_STATUSES = [
  "pending",
  "accepted",
  "rejected",
] as const;
export type ConceptReviewStatus = (typeof CONCEPT_REVIEW_STATUSES)[number];

/**
 * The institute's concepts, per subject (Phase 59; objectives and prerequisites attach in Phase 60). Made only from
 * concepts a teacher accepted in a lesson record, matched by title within the subject. Archived, never deleted.
 */
export const concepts = pgTable(
  "concepts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    subjectId: uuid("subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    syllabusUnitId: uuid("syllabus_unit_id"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("concepts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("concepts_tenant_id_subject_key").on(
      t.tenantId,
      t.id,
      t.subjectId,
      t.branchProgramId,
    ),
    uniqueIndex("concepts_subject_title_lower_key").on(
      t.tenantId,
      t.subjectId,
      sql`lower(${t.title})`,
    ),
    foreignKey({
      name: "concepts_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    foreignKey({
      name: "concepts_unit_fk",
      columns: [t.tenantId, t.syllabusUnitId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        syllabusUnits.tenantId,
        syllabusUnits.id,
        syllabusUnits.subjectId,
        syllabusUnits.branchProgramId,
      ],
    }),
    check(
      "concepts_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check(
      "concepts_description_valid",
      sql`char_length(${t.description}) <= 500`,
    ),
  ],
);

/**
 * What one teacher taught one class or batch in one subject on one day. `original_note` is exactly what the teacher
 * typed. After confirming, changes are corrections: the earlier note, unit and concepts stay in
 * `lesson_record_versions` and `lesson_concepts` of the earlier version (database trigger).
 */
export const lessonRecords = pgTable(
  "lesson_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    subjectId: uuid("subject_id").notNull(),
    taughtOn: date("taught_on", { mode: "string" }).notNull(),
    timetableSlotId: uuid("timetable_slot_id"),
    syllabusUnitId: uuid("syllabus_unit_id"),
    originalNote: text("original_note").notNull(),
    language: text("language").$type<LessonLanguage>().notNull(),
    status: text("status")
      .$type<LessonRecordStatus>()
      .notNull()
      .default("draft"),
    version: integer("version").notNull().default(1),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id),
    confirmedAt: timestamptz("confirmed_at"),
    /** `lessons.review`: a coordinator saw the record, with an optional comment. Never changes the record. */
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    reviewNote: text("review_note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("lesson_records_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("lesson_records_slot_day_key")
      .on(t.tenantId, t.timetableSlotId, t.taughtOn)
      .where(sql`${t.timetableSlotId} IS NOT NULL`),
    index("lesson_records_day_idx").on(t.tenantId, t.taughtOn),
    index("lesson_records_section_idx").on(
      t.tenantId,
      t.sectionId,
      t.subjectId,
    ),
    index("lesson_records_batch_idx").on(t.tenantId, t.batchId, t.subjectId),
    index("lesson_records_staff_idx").on(t.tenantId, t.staffId, t.taughtOn),
    foreignKey({
      name: "lesson_records_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "lesson_records_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "lesson_records_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "lesson_records_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    foreignKey({
      name: "lesson_records_slot_fk",
      columns: [t.tenantId, t.timetableSlotId],
      foreignColumns: [timetableSlots.tenantId, timetableSlots.id],
    }),
    foreignKey({
      name: "lesson_records_unit_fk",
      columns: [t.tenantId, t.syllabusUnitId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        syllabusUnits.tenantId,
        syllabusUnits.id,
        syllabusUnits.subjectId,
        syllabusUnits.branchProgramId,
      ],
    }),
    check(
      "lesson_records_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
    check(
      "lesson_records_note_valid",
      sql`btrim(${t.originalNote}) <> '' AND char_length(${t.originalNote}) <= 2000`,
    ),
    check(
      "lesson_records_language_valid",
      sql`${t.language} IN ('en', 'hi', 'hinglish')`,
    ),
    check(
      "lesson_records_status_valid",
      sql`${t.status} IN ('draft', 'confirmed', 'corrected')`,
    ),
    check("lesson_records_day_valid", sql`${t.taughtOn} >= DATE '2000-01-01'`),
    check(
      "lesson_records_confirmed_valid",
      sql`(${t.status} = 'draft') = (${t.confirmedAt} IS NULL)
        AND (${t.confirmedByUserId} IS NULL) = (${t.confirmedAt} IS NULL)
        AND (${t.status} = 'corrected') = (${t.version} > 1)
        AND ${t.version} BETWEEN 1 AND 100`,
    ),
    check(
      "lesson_records_review_valid",
      sql`(${t.reviewedByUserId} IS NULL) = (${t.reviewedAt} IS NULL)
        AND (${t.reviewNote} IS NULL OR (${t.reviewedAt} IS NOT NULL AND char_length(${t.reviewNote}) <= 500))`,
    ),
  ],
);

/** An earlier version of a corrected record: what it said before, why it changed, who changed it. Never changes. */
export const lessonRecordVersions = pgTable(
  "lesson_record_versions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    recordId: uuid("record_id").notNull(),
    version: integer("version").notNull(),
    originalNote: text("original_note").notNull(),
    language: text("language").$type<LessonLanguage>().notNull(),
    syllabusUnitId: uuid("syllabus_unit_id"),
    reason: text("reason").notNull(),
    correctedByUserId: uuid("corrected_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("lesson_record_versions_record_version_key").on(
      t.tenantId,
      t.recordId,
      t.version,
    ),
    foreignKey({
      name: "lesson_record_versions_record_fk",
      columns: [t.tenantId, t.recordId],
      foreignColumns: [lessonRecords.tenantId, lessonRecords.id],
    }),
    check(
      "lesson_record_versions_reason_valid",
      sql`btrim(${t.reason}) <> '' AND char_length(${t.reason}) <= 300`,
    ),
  ],
);

/**
 * The topics and concepts of one version of a lesson record. A teacher's own concept is accepted when written; an AI
 * suggestion waits (`pending`) until the teacher accepts (possibly edited) or rejects it.
 */
export const lessonConcepts = pgTable(
  "lesson_concepts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    recordId: uuid("record_id").notNull(),
    recordVersion: integer("record_version").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    source: text("source").$type<ContentSource>().notNull(),
    reviewStatus: text("review_status").$type<ConceptReviewStatus>().notNull(),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    /** The institute concept this became once the record was confirmed (accepted only). */
    conceptId: uuid("concept_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("lesson_concepts_tenant_id_id_key").on(t.tenantId, t.id),
    index("lesson_concepts_record_idx").on(
      t.tenantId,
      t.recordId,
      t.recordVersion,
    ),
    index("lesson_concepts_concept_idx").on(t.tenantId, t.conceptId),
    foreignKey({
      name: "lesson_concepts_record_fk",
      columns: [t.tenantId, t.recordId],
      foreignColumns: [lessonRecords.tenantId, lessonRecords.id],
    }),
    foreignKey({
      name: "lesson_concepts_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "lesson_concepts_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check(
      "lesson_concepts_description_valid",
      sql`char_length(${t.description}) <= 500`,
    ),
    check(
      "lesson_concepts_source_valid",
      sql`${t.source} IN ('teacher', 'ai_draft')`,
    ),
    check(
      "lesson_concepts_review_valid",
      sql`${t.reviewStatus} IN ('pending', 'accepted', 'rejected')
        AND (${t.reviewStatus} = 'pending') = (${t.reviewedAt} IS NULL)
        AND (${t.reviewedByUserId} IS NULL) = (${t.reviewedAt} IS NULL)
        AND (${t.source} = 'ai_draft' OR ${t.reviewStatus} = 'accepted')
        AND (${t.conceptId} IS NULL OR ${t.reviewStatus} = 'accepted')`,
    ),
    check(
      "lesson_concepts_sort_valid",
      sql`${t.sortOrder} BETWEEN 0 AND 100 AND ${t.recordVersion} BETWEEN 1 AND 100`,
    ),
  ],
);

export const EDUCATION_AI_PURPOSES = [
  "structure_note",
  "suggest_objectives",
  "draft_activity",
  "suggest_rating",
  "support_guidance",
] as const;
export type EducationAiPurpose = (typeof EDUCATION_AI_PURPOSES)[number];
export const EDUCATION_AI_STATUSES = [
  "reserved",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type EducationAiStatus = (typeof EDUCATION_AI_STATUSES)[number];

/** The education AI budget (Phases 59 and 61): one row per institute; no row means nothing is sent. */
export const educationAiBudgets = pgTable(
  "education_ai_budgets",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    monthlyLimitMicroUsd: bigint("monthly_limit_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "education_ai_budgets_limit_valid",
      sql`${t.monthlyLimitMicroUsd} >= 0 AND ${t.monthlyLimitMicroUsd} <= 1000000000`,
    ),
  ],
);

/** One row per AI call for education: counts and cost only, never the note, the concepts or the answer. */
export const educationAiUsage = pgTable(
  "education_ai_usage",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    purpose: text("purpose").$type<EducationAiPurpose>().notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").$type<EducationAiStatus>().notNull(),
    reservedMicroUsd: bigint("reserved_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    errorCode: text("error_code"),
    createdAt: createdAtColumn(),
    completedAt: timestamptz("completed_at"),
  },
  (t) => [
    index("education_ai_usage_month_idx").on(t.tenantId, t.createdAt),
    check(
      "education_ai_usage_purpose_valid",
      sql`${t.purpose} IN ('structure_note', 'suggest_objectives', 'draft_activity', 'suggest_rating', 'support_guidance')`,
    ),
    check(
      "education_ai_usage_status_valid",
      sql`${t.status} IN ('reserved', 'succeeded', 'failed', 'blocked')`,
    ),
    check(
      "education_ai_usage_labels_valid",
      sql`${t.provider} ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length(${t.model}) BETWEEN 1 AND 100`,
    ),
    check(
      "education_ai_usage_amounts_valid",
      sql`${t.reservedMicroUsd} >= 0 AND ${t.costMicroUsd} >= 0 AND (${t.inputTokens} IS NULL OR ${t.inputTokens} >= 0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens} >= 0)`,
    ),
    check(
      "education_ai_usage_error_valid",
      sql`${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
    check(
      "education_ai_usage_completion_valid",
      sql`(${t.status} = 'reserved') = (${t.completedAt} IS NULL) AND (${t.status} <> 'blocked' OR ${t.costMicroUsd} = 0)`,
    ),
  ],
);

export type ConceptRow = typeof concepts.$inferSelect;
export type LessonRecordRow = typeof lessonRecords.$inferSelect;
export type LessonConceptRow = typeof lessonConcepts.$inferSelect;
