import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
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
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

/**
 * School academic structure (README §8.1, §8.3, §33.4, ADR-0011): academic years, classes, sections and subjects.
 * All of it is CONFIGURATION DATA an owner edits. "Classes 1 to 10" exists only in the development seed; nothing
 * in application code knows it, so another institute can run Classes 1 to 12, or a different year calendar.
 *
 *  - ACADEMIC YEARS belong to the institute (§33.1), not to a branch. Whether coaching uses them is Phase 13's choice.
 *  - CLASSES and SUBJECTS belong to one branch-program pair. Classes are refused (by a trigger as well as the service)
 *    under a program whose academic model is not `school`. Subjects may sit under any pair: README §8.2 gives coaching
 *    subjects too, and Phase 13 should not need a second table for them.
 *  - SECTIONS belong to one class in one academic year. Section A of Class 5 in 2026-27 is a different row from the
 *    same-named section the next year, so class teachers, capacity and promotion can differ year to year.
 *
 * Every table follows ADR-0002: `tenant_id`, `UNIQUE (tenant_id, id)` and composite foreign keys, so a section can never
 * point at another institute's class or year. `(tenant, branch_program, branch)` proves the stored branch is the pair's
 * branch (the same key Phase 11 uses), so branch scope stays a plain column. Names are unique ignoring case.
 *
 * Rows are archived (`archived_at`), never deleted: placements (Phase 12B), fee structures and results (later phases)
 * point at them. Archiving hides a row from new work and changes no other row.
 */

/** Longest name or label (database CHECK and `MAX_NAME_LENGTH` in the module agree). */
const NAME_MAX = 50;

/** A session longer than this many days is almost certainly a typing mistake (for example the wrong year). */
export const MAX_ACADEMIC_YEAR_DAYS = 400;

export const academicYears = pgTable(
  "academic_years",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** What people call it, for example "2026-27". Unique per institute, ignoring case. */
    name: text("name").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("academic_years_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("academic_years_tenant_name_lower_key").on(
      t.tenantId,
      sql`lower(${t.name})`,
    ),
    check(
      "academic_years_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= ${sql.raw(String(NAME_MAX))}`,
    ),
    check(
      "academic_years_dates_valid",
      sql`${t.endsOn} > ${t.startsOn}
          AND ${t.startsOn} >= DATE '2000-01-01'
          AND ${t.endsOn} - ${t.startsOn} <= ${sql.raw(String(MAX_ACADEMIC_YEAR_DAYS))}`,
    ),
  ],
);

export const schoolClasses = pgTable(
  "school_classes",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    /** That pair's branch, kept here so branch scope is a plain column. The composite key proves it matches. */
    branchId: uuid("branch_id").notNull(),
    /** What the institute calls the class, such as a grade number or a stage name. */
    name: text("name").notNull(),
    /** Display order only. Not unique, and nothing depends on it meaning "grade number". */
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("school_classes_tenant_id_id_key").on(t.tenantId, t.id),
    // Lets a section and (Phase 12B) a placement carry BOTH the class id and its pair and branch, and have the
    // database prove they agree.
    unique("school_classes_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    uniqueIndex("school_classes_pair_name_lower_key").on(
      t.tenantId,
      t.branchProgramId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "school_classes_pair_branch_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    index("school_classes_tenant_branch_idx").on(t.tenantId, t.branchId),
    check(
      "school_classes_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= ${sql.raw(String(NAME_MAX))}`,
    ),
    check(
      "school_classes_sort_order_valid",
      sql`${t.sortOrder} BETWEEN 0 AND 1000`,
    ),
  ],
);

export const schoolSections = pgTable(
  "school_sections",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    classId: uuid("class_id").notNull(),
    academicYearId: uuid("academic_year_id").notNull(),
    /** For example "A". Unique within the class and year, ignoring case. */
    name: text("name").notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("school_sections_tenant_id_id_key").on(t.tenantId, t.id),
    // Lets a teacher assignment (Phase 14B.1) prove the section sits in its branch-program pair and branch.
    unique("school_sections_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    // Lets a placement (Phase 12B) prove its class and year are the section's own.
    unique("school_sections_tenant_id_class_year_key").on(
      t.tenantId,
      t.id,
      t.classId,
      t.academicYearId,
    ),
    // README §8.1: unique (tenant, branch-program, year, class, section name). The class already fixes the pair,
    // so this is the same rule as (tenant, class, year, name); the pair is listed to match the brief literally.
    uniqueIndex("school_sections_unique_name_lower_key").on(
      t.tenantId,
      t.branchProgramId,
      t.academicYearId,
      t.classId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "school_sections_class_fk",
      columns: [t.tenantId, t.classId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolClasses.tenantId,
        schoolClasses.id,
        schoolClasses.branchProgramId,
        schoolClasses.branchId,
      ],
    }),
    foreignKey({
      name: "school_sections_academic_year_fk",
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
    }),
    index("school_sections_tenant_year_idx").on(t.tenantId, t.academicYearId),
    index("school_sections_tenant_class_idx").on(t.tenantId, t.classId),
    index("school_sections_tenant_branch_idx").on(t.tenantId, t.branchId),
    check(
      "school_sections_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= ${sql.raw(String(NAME_MAX))}`,
    ),
  ],
);

export const subjects = pgTable(
  "subjects",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("subjects_tenant_id_id_key").on(t.tenantId, t.id),
    unique("subjects_tenant_id_id_pair_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
    ),
    uniqueIndex("subjects_pair_name_lower_key").on(
      t.tenantId,
      t.branchProgramId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "subjects_pair_branch_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    index("subjects_tenant_branch_idx").on(t.tenantId, t.branchId),
    check(
      "subjects_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= ${sql.raw(String(NAME_MAX))}`,
    ),
    check("subjects_sort_order_valid", sql`${t.sortOrder} BETWEEN 0 AND 1000`),
  ],
);

/**
 * Which subjects a class studies (ADR-0087). A class with no rows studies every subject of its program, so
 * institutes set up before this table keep working. Both composite keys carry the branch-program pair, so a class
 * can never be given another program's subject.
 */
export const classSubjects = pgTable(
  "class_subjects",
  {
    tenantId: tenantIdColumn(),
    classId: uuid("class_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.classId, t.subjectId] }),
    foreignKey({
      name: "class_subjects_class_fk",
      columns: [t.tenantId, t.classId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolClasses.tenantId,
        schoolClasses.id,
        schoolClasses.branchProgramId,
        schoolClasses.branchId,
      ],
    }),
    foreignKey({
      name: "class_subjects_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
  ],
);

/**
 * Where a school enrollment sits in one academic year: its class and section (Phase 12B, ADR-0012, README §8.1).
 *
 * A placement is a ROW IN TIME. It is never edited to move a student: moving ends the current row (`ended_at`) and
 * adds a new one, so the table is also the placement history. The only change a trigger allows is ending a current
 * row; deleting is refused. At most ONE current row exists per enrollment per academic year (a partial unique index).
 *
 * Composite keys let the database prove what the service checks: the enrollment, the class and the section all sit
 * in the same branch-program pair and branch, the section belongs to that class and year, and the class is under a
 * school-style program (the class trigger from migration 0009). A trigger also refuses placing an enrollment that
 * is not active. Archiving a class, section or year never touches a placement.
 */
export const enrollmentPlacements = pgTable(
  "enrollment_placements",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enrollmentId: uuid("enrollment_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    academicYearId: uuid("academic_year_id").notNull(),
    classId: uuid("class_id").notNull(),
    sectionId: uuid("section_id").notNull(),
    placedByUserId: uuid("placed_by_user_id")
      .notNull()
      .references(() => users.id),
    placedAt: timestamp("placed_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    })
      .notNull()
      .defaultNow(),
    /** Staff text for why the student was placed or moved. The form warns not to put personal details in it. */
    reason: text("reason"),
    /** NULL while this is the current placement. */
    endedAt: timestamp("ended_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
    endedByUserId: uuid("ended_by_user_id").references(() => users.id),
    endedReason: text("ended_reason"),
  },
  (t) => [
    unique("enrollment_placements_tenant_id_id_key").on(t.tenantId, t.id),
    // One CURRENT placement per enrollment per academic year. History rows (ended_at set) are not limited.
    uniqueIndex("enrollment_placements_one_current_key")
      .on(t.tenantId, t.enrollmentId, t.academicYearId)
      .where(sql`${t.endedAt} IS NULL`),
    foreignKey({
      name: "enrollment_placements_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId, t.branchProgramId, t.branchId],
      foreignColumns: [
        studentEnrollments.tenantId,
        studentEnrollments.id,
        studentEnrollments.branchProgramId,
        studentEnrollments.branchId,
      ],
    }),
    foreignKey({
      name: "enrollment_placements_class_fk",
      columns: [t.tenantId, t.classId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolClasses.tenantId,
        schoolClasses.id,
        schoolClasses.branchProgramId,
        schoolClasses.branchId,
      ],
    }),
    foreignKey({
      name: "enrollment_placements_section_fk",
      columns: [t.tenantId, t.sectionId, t.classId, t.academicYearId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.classId,
        schoolSections.academicYearId,
      ],
    }),
    foreignKey({
      name: "enrollment_placements_academic_year_fk",
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
    }),
    index("enrollment_placements_tenant_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
      t.placedAt,
    ),
    index("enrollment_placements_current_section_idx")
      .on(t.tenantId, t.sectionId)
      .where(sql`${t.endedAt} IS NULL`),
    index("enrollment_placements_tenant_branch_idx").on(t.tenantId, t.branchId),
    check(
      "enrollment_placements_ended_consistent",
      sql`(${t.endedAt} IS NULL) = (${t.endedByUserId} IS NULL)
          AND (${t.endedAt} IS NOT NULL OR ${t.endedReason} IS NULL)
          AND (${t.endedAt} IS NULL OR ${t.endedAt} >= ${t.placedAt})`,
    ),
    check(
      "enrollment_placements_reason_length",
      sql`(${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 3 AND 200)
          AND (${t.endedReason} IS NULL OR char_length(${t.endedReason}) BETWEEN 3 AND 200)`,
    ),
  ],
);

export type AcademicYearRow = typeof academicYears.$inferSelect;
export type SchoolClassRow = typeof schoolClasses.$inferSelect;
export type SchoolSectionRow = typeof schoolSections.$inferSelect;
export type SubjectRow = typeof subjects.$inferSelect;
export type EnrollmentPlacementRow = typeof enrollmentPlacements.$inferSelect;
