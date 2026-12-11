import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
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
import { academicYears, schoolClasses, subjects } from "./academics";
import { coachingBatches, coachingCourses } from "./coaching";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * Examinations (Phase 22, ADR-0029). A grade scale turns a percentage into a grade: the band with the highest
 * `min_percent` at or below the percentage. Bands never change once any examination uses the scale.
 */
export const gradeScales = pgTable(
  "grade_scales",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    /** A subject is passed at this percentage or above, unless its paper sets its own pass marks. */
    passPercent: numeric("pass_percent", {
      precision: 5,
      scale: 2,
    }).notNull(),
    /** A placeholder scale the institute has not confirmed. Shown as "demo" everywhere it appears. */
    isDemo: boolean("is_demo").notNull().default(false),
    archivedAt: archivedAtColumn(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("grade_scales_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("grade_scales_tenant_name_lower_key").on(
      t.tenantId,
      sql`lower(${t.name})`,
    ),
    check(
      "grade_scales_name_valid",
      sql`btrim(${t.name}) = ${t.name} AND char_length(${t.name}) BETWEEN 1 AND 80`,
    ),
    check(
      "grade_scales_pass_percent_valid",
      sql`${t.passPercent} > 0 AND ${t.passPercent} <= 100`,
    ),
  ],
);

export const gradeScaleBands = pgTable(
  "grade_scale_bands",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    scaleId: uuid("scale_id").notNull(),
    minPercent: numeric("min_percent", { precision: 5, scale: 2 }).notNull(),
    grade: text("grade").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("grade_scale_bands_min_key").on(t.tenantId, t.scaleId, t.minPercent),
    unique("grade_scale_bands_grade_key").on(t.tenantId, t.scaleId, t.grade),
    foreignKey({
      name: "grade_scale_bands_scale_fk",
      columns: [t.tenantId, t.scaleId],
      foreignColumns: [gradeScales.tenantId, gradeScales.id],
    }),
    check(
      "grade_scale_bands_min_valid",
      sql`${t.minPercent} >= 0 AND ${t.minPercent} <= 100`,
    ),
    check(
      "grade_scale_bands_grade_valid",
      sql`btrim(${t.grade}) = ${t.grade} AND char_length(${t.grade}) BETWEEN 1 AND 10`,
    ),
  ],
);

export const EXAMINATION_KINDS = ["school", "coaching"] as const;
export type ExaminationKind = (typeof EXAMINATION_KINDS)[number];
/** School exams and coaching tests keep separate formats: each kind has its own categories. */
export const SCHOOL_EXAM_CATEGORIES = [
  "unit_test",
  "term",
  "half_yearly",
  "annual",
  "pre_board",
] as const;
export const COACHING_TEST_CATEGORIES = [
  "chapter_test",
  "weekly_test",
  "mock_test",
  "full_syllabus",
] as const;
export type ExaminationCategory =
  | (typeof SCHOOL_EXAM_CATEGORIES)[number]
  | (typeof COACHING_TEST_CATEGORIES)[number];

const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/** A school exam for one class in one academic year, or a coaching test for one batch. */
export const examinations = pgTable(
  "examinations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind").$type<ExaminationKind>().notNull(),
    category: text("category").$type<ExaminationCategory>().notNull(),
    name: text("name").notNull(),
    academicYearId: uuid("academic_year_id"),
    classId: uuid("class_id"),
    courseId: uuid("course_id"),
    batchId: uuid("batch_id"),
    gradeScaleId: uuid("grade_scale_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    archivedAt: archivedAtColumn(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("examinations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("examinations_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    index("examinations_tenant_branch_idx").on(t.tenantId, t.branchId),
    foreignKey({
      name: "examinations_class_fk",
      columns: [t.tenantId, t.classId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolClasses.tenantId,
        schoolClasses.id,
        schoolClasses.branchProgramId,
        schoolClasses.branchId,
      ],
    }),
    foreignKey({
      name: "examinations_year_fk",
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
    }),
    foreignKey({
      name: "examinations_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId, t.branchId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
        coachingCourses.branchId,
      ],
    }),
    foreignKey({
      name: "examinations_batch_fk",
      columns: [t.tenantId, t.batchId, t.courseId],
      foreignColumns: [
        coachingBatches.tenantId,
        coachingBatches.id,
        coachingBatches.courseId,
      ],
    }),
    foreignKey({
      name: "examinations_scale_fk",
      columns: [t.tenantId, t.gradeScaleId],
      foreignColumns: [gradeScales.tenantId, gradeScales.id],
    }),
    check(
      "examinations_shape",
      sql`(${t.kind} = 'school' AND ${t.category} IN (${list(SCHOOL_EXAM_CATEGORIES)})
        AND ${t.classId} IS NOT NULL AND ${t.academicYearId} IS NOT NULL AND ${t.courseId} IS NULL AND ${t.batchId} IS NULL)
      OR (${t.kind} = 'coaching' AND ${t.category} IN (${list(COACHING_TEST_CATEGORIES)})
        AND ${t.courseId} IS NOT NULL AND ${t.batchId} IS NOT NULL AND ${t.classId} IS NULL AND ${t.academicYearId} IS NULL)`,
    ),
    check(
      "examinations_name_valid",
      sql`btrim(${t.name}) = ${t.name} AND char_length(${t.name}) BETWEEN 1 AND 120`,
    ),
    check(
      "examinations_dates_valid",
      sql`${t.startsOn} IS NULL OR ${t.endsOn} IS NULL OR ${t.startsOn} <= ${t.endsOn}`,
    ),
  ],
);

/** One paper: a subject of an examination, with its maximum (and optional own pass) marks. */
export const examinationSubjects = pgTable(
  "examination_subjects",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    examinationId: uuid("examination_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    maxMarks: numeric("max_marks", { precision: 6, scale: 2 }).notNull(),
    passMarks: numeric("pass_marks", { precision: 6, scale: 2 }),
    heldOn: date("held_on", { mode: "string" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("examination_subjects_subject_key").on(
      t.tenantId,
      t.examinationId,
      t.subjectId,
    ),
    unique("examination_subjects_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    foreignKey({
      name: "examination_subjects_examination_fk",
      columns: [t.tenantId, t.examinationId, t.branchProgramId, t.branchId],
      foreignColumns: [
        examinations.tenantId,
        examinations.id,
        examinations.branchProgramId,
        examinations.branchId,
      ],
    }),
    foreignKey({
      name: "examination_subjects_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    check(
      "examination_subjects_marks_valid",
      sql`${t.maxMarks} > 0 AND ${t.maxMarks} <= 1000
        AND (${t.passMarks} IS NULL OR (${t.passMarks} > 0 AND ${t.passMarks} <= ${t.maxMarks}))`,
    ),
  ],
);

export type GradeScaleRow = typeof gradeScales.$inferSelect;
export type GradeScaleBandRow = typeof gradeScaleBands.$inferSelect;
export type ExaminationRow = typeof examinations.$inferSelect;
export type ExaminationSubjectRow = typeof examinationSubjects.$inferSelect;
