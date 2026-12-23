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
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Early-warning indicators, Phase 74 (ADR-0079): fixed rules over submitted registers and published marks raise a
 * flag with its evidence for a person to review. A flag is never a label, score or rank, never reaches a student or a
 * family, and nothing happens automatically because of it.
 */
export const EARLY_WARNING_KINDS = [
  "attendance_low",
  "consecutive_absences",
  "marks_drop",
] as const;
export type EarlyWarningKind = (typeof EARLY_WARNING_KINDS)[number];
export const EARLY_WARNING_STATUSES = [
  "open",
  "action_taken",
  "no_action",
  "dismissed",
] as const;
export type EarlyWarningStatus = (typeof EARLY_WARNING_STATUSES)[number];

/** The evidence behind a flag: what the rule saw, so the reviewer can check it. */
export type EarlyWarningEvidence =
  | {
      kind: "attendance_low";
      from: string;
      to: string;
      present: number;
      late: number;
      absent: number;
      leave: number;
      percent: number;
      threshold: number;
      /** The latest absence in the window. */
      lastAbsentOn: string;
    }
  | {
      kind: "consecutive_absences";
      dates: string[];
      threshold: number;
    }
  | {
      kind: "marks_drop";
      latest: { exam: string; on: string; percent: number };
      earlier: { exam: string; on: string; percent: number }[];
      drop: number;
      threshold: number;
    };

/** The institute's thresholds. No row: the defaults in the rules module. */
export const earlyWarningSettings = pgTable(
  "early_warning_settings",
  {
    tenantId: tenantIdColumn().primaryKey(),
    attendanceDays: integer("attendance_days").notNull(),
    attendanceBelowPercent: integer("attendance_below_percent").notNull(),
    minSessions: integer("min_sessions").notNull(),
    consecutiveAbsences: integer("consecutive_absences").notNull(),
    marksDropPercent: integer("marks_drop_percent").notNull(),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "early_warning_settings_valid",
      sql`${t.attendanceDays} BETWEEN 7 AND 180
        AND ${t.attendanceBelowPercent} BETWEEN 10 AND 100
        AND ${t.minSessions} BETWEEN 1 AND 200
        AND ${t.consecutiveAbsences} BETWEEN 2 AND 30
        AND ${t.marksDropPercent} BETWEEN 5 AND 100`,
    ),
  ],
);

export const earlyWarningFlags = pgTable(
  "early_warning_flags",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind").$type<EarlyWarningKind>().notNull(),
    evidence: jsonb("evidence").$type<EarlyWarningEvidence>().notNull(),
    /** The day the rule saw it (institute time). */
    raisedOn: date("raised_on", { mode: "string" }).notNull(),
    status: text("status")
      .$type<EarlyWarningStatus>()
      .notNull()
      .default("open"),
    reviewNote: text("review_note"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("early_warning_flags_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("early_warning_flags_open_key")
      .on(t.tenantId, t.enrollmentId, t.kind)
      .where(sql`${t.status} = 'open'`),
    index("early_warning_flags_branch_idx").on(
      t.tenantId,
      t.branchId,
      t.status,
    ),
    foreignKey({
      name: "early_warning_flags_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "early_warning_flags_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "early_warning_flags_valid",
      sql`${t.kind} IN (${list(EARLY_WARNING_KINDS)})
        AND ${t.status} IN (${list(EARLY_WARNING_STATUSES)})
        AND jsonb_typeof(${t.evidence}) = 'object' AND ${t.evidence} ->> 'kind' = ${t.kind}
        AND pg_column_size(${t.evidence}) <= 8192
        AND (${t.status} = 'open') = (${t.reviewedAt} IS NULL)
        AND (${t.reviewedAt} IS NULL) = (${t.reviewedByUserId} IS NULL)
        AND (${t.reviewNote} IS NULL OR char_length(${t.reviewNote}) <= 500)
        AND (${t.status} IN ('open', 'dismissed') OR (${t.reviewNote} IS NOT NULL AND btrim(${t.reviewNote}) <> ''))`,
    ),
  ],
);

export type EarlyWarningFlagRow = typeof earlyWarningFlags.$inferSelect;
