import { sql } from "drizzle-orm";
import {
  boolean,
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
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Evidence-based growth profile, Phase 70 (ADR-0075). A time-bounded description of one student, written and confirmed
 * by a teacher from evidence already recorded; never a single score, never compared with other students.
 *
 * Content is immutable: every save is a new version (`growth_snapshot_versions` + its `growth_snapshot_entries`); the
 * snapshot points at the version shown. Families see only teacher-confirmed snapshots.
 */
export const GROWTH_STAGES = [
  "early_years",
  "primary",
  "middle",
  "secondary",
] as const;
export type GrowthStage = (typeof GROWTH_STAGES)[number];

export const GROWTH_DIMENSION_KEYS = [
  "understanding",
  "application",
  "reasoning",
  "expression",
  "curiosity",
  "persistence",
  "collaboration",
  "growth_over_time",
] as const;
export type GrowthDimensionKey = (typeof GROWTH_DIMENSION_KEYS)[number];

/** What a dimension's evidence may point at: rows of the same student (checked by the database). */
export const GROWTH_EVIDENCE_KINDS = [
  "observation",
  "assessment",
  "activity",
  "attempt",
] as const;
export type GrowthEvidenceKind = (typeof GROWTH_EVIDENCE_KINDS)[number];
export type GrowthEvidenceRef = { kind: GrowthEvidenceKind; id: string };

export const GROWTH_SNAPSHOT_STATUSES = ["draft", "teacher_confirmed"] as const;
export type GrowthSnapshotStatus = (typeof GROWTH_SNAPSHOT_STATUSES)[number];

const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/** A stage rubric (configuration, defaults from `config/growth-rubrics`). Early years never has levels. */
export const growthRubrics = pgTable(
  "growth_rubrics",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    stage: text("stage").$type<GrowthStage>().notNull(),
    /** Who it is for, in words ("Nursery to UKG"). */
    appliesTo: text("applies_to").notNull(),
    /** Descriptive levels ("beginning", "developing", "secure"), never numbers. Empty means no levels. */
    levels: jsonb("levels").$type<string[]>().notNull().default([]),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("growth_rubrics_tenant_id_id_key").on(t.tenantId, t.id),
    unique("growth_rubrics_key").on(t.tenantId, t.key),
    check(
      "growth_rubrics_stage_valid",
      sql`${t.stage} IN (${list(GROWTH_STAGES)})`,
    ),
    check("growth_rubrics_key_valid", sql`${t.key} ~ '^[a-z][a-z0-9_]{1,39}$'`),
    check(
      "growth_rubrics_text_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 80 AND char_length(${t.appliesTo}) <= 120`,
    ),
    check(
      "growth_rubrics_levels_shape",
      sql`jsonb_typeof(${t.levels}) = 'array' AND jsonb_array_length(${t.levels}) <= 5`,
    ),
    check(
      "growth_rubrics_early_years_no_levels",
      sql`${t.stage} <> 'early_years' OR jsonb_array_length(${t.levels}) = 0`,
    ),
  ],
);

/** One dimension of a rubric, with what it means and what evidence supports it, so teachers can explain it. */
export const growthDimensions = pgTable(
  "growth_dimensions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    rubricId: uuid("rubric_id").notNull(),
    key: text("key").$type<GrowthDimensionKey>().notNull(),
    name: text("name").notNull(),
    meaning: text("meaning").notNull(),
    evidenceHint: text("evidence_hint").notNull(),
    position: integer("position").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("growth_dimensions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("growth_dimensions_key").on(t.tenantId, t.rubricId, t.key),
    foreignKey({
      name: "growth_dimensions_rubric_fk",
      columns: [t.tenantId, t.rubricId],
      foreignColumns: [growthRubrics.tenantId, growthRubrics.id],
    }),
    check(
      "growth_dimensions_key_valid",
      sql`${t.key} IN (${list(GROWTH_DIMENSION_KEYS)})`,
    ),
    check(
      "growth_dimensions_text_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 60
        AND btrim(${t.meaning}) <> '' AND char_length(${t.meaning}) <= 400
        AND btrim(${t.evidenceHint}) <> '' AND char_length(${t.evidenceHint}) <= 300`,
    ),
  ],
);

export const growthSnapshots = pgTable(
  "growth_snapshots",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    rubricId: uuid("rubric_id").notNull(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    status: text("status")
      .$type<GrowthSnapshotStatus>()
      .notNull()
      .default("draft"),
    /** The version shown (0 until the first save). */
    version: integer("version").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id),
    confirmedAt: timestamptz("confirmed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("growth_snapshots_tenant_id_id_key").on(t.tenantId, t.id),
    unique("growth_snapshots_period_key").on(
      t.tenantId,
      t.enrollmentId,
      t.periodStart,
      t.periodEnd,
    ),
    index("growth_snapshots_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "growth_snapshots_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "growth_snapshots_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "growth_snapshots_rubric_fk",
      columns: [t.tenantId, t.rubricId],
      foreignColumns: [growthRubrics.tenantId, growthRubrics.id],
    }),
    check(
      "growth_snapshots_status_valid",
      sql`${t.status} IN (${list(GROWTH_SNAPSHOT_STATUSES)})`,
    ),
    check(
      "growth_snapshots_period_valid",
      sql`${t.periodEnd} >= ${t.periodStart} AND ${t.periodEnd} - ${t.periodStart} <= 400`,
    ),
    check(
      "growth_snapshots_confirmed_consistent",
      sql`(${t.status} = 'teacher_confirmed') = (${t.confirmedAt} IS NOT NULL)
        AND (${t.confirmedAt} IS NULL) = (${t.confirmedByUserId} IS NULL)
        AND (${t.status} = 'draft' OR ${t.version} > 0)`,
    ),
  ],
);

/** Every saved version's summary, with why it changed. Insert-only. */
export const growthSnapshotVersions = pgTable(
  "growth_snapshot_versions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    snapshotId: uuid("snapshot_id").notNull(),
    version: integer("version").notNull(),
    summary: text("summary").notNull(),
    changeReason: text("change_reason"),
    savedByUserId: uuid("saved_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("growth_snapshot_versions_key").on(
      t.tenantId,
      t.snapshotId,
      t.version,
    ),
    foreignKey({
      name: "growth_snapshot_versions_snapshot_fk",
      columns: [t.tenantId, t.snapshotId],
      foreignColumns: [growthSnapshots.tenantId, growthSnapshots.id],
    }),
    check(
      "growth_snapshot_versions_text_valid",
      sql`char_length(${t.summary}) <= 1200 AND (${t.changeReason} IS NULL OR char_length(${t.changeReason}) <= 300)`,
    ),
  ],
);

/**
 * One dimension in one version: a descriptive note, an optional descriptive level (never in early years) and the
 * evidence behind it. No evidence means "not enough evidence yet": then there is no note and no level.
 */
export const growthSnapshotEntries = pgTable(
  "growth_snapshot_entries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    snapshotId: uuid("snapshot_id").notNull(),
    version: integer("version").notNull(),
    dimensionId: uuid("dimension_id").notNull(),
    note: text("note").notNull().default(""),
    level: text("level"),
    evidence: jsonb("evidence")
      .$type<GrowthEvidenceRef[]>()
      .notNull()
      .default([]),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("growth_snapshot_entries_key").on(
      t.tenantId,
      t.snapshotId,
      t.version,
      t.dimensionId,
    ),
    foreignKey({
      name: "growth_snapshot_entries_version_fk",
      columns: [t.tenantId, t.snapshotId, t.version],
      foreignColumns: [
        growthSnapshotVersions.tenantId,
        growthSnapshotVersions.snapshotId,
        growthSnapshotVersions.version,
      ],
    }),
    foreignKey({
      name: "growth_snapshot_entries_dimension_fk",
      columns: [t.tenantId, t.dimensionId],
      foreignColumns: [growthDimensions.tenantId, growthDimensions.id],
    }),
    check(
      "growth_snapshot_entries_evidence_shape",
      sql`jsonb_typeof(${t.evidence}) = 'array' AND jsonb_array_length(${t.evidence}) <= 20`,
    ),
    check(
      "growth_snapshot_entries_needs_evidence",
      sql`jsonb_array_length(${t.evidence}) > 0 OR (${t.note} = '' AND ${t.level} IS NULL)`,
    ),
    check(
      "growth_snapshot_entries_note_valid",
      sql`char_length(${t.note}) <= 400`,
    ),
  ],
);
