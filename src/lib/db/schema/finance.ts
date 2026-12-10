import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  timestamp,
  foreignKey,
  index,
  integer,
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
import { academicYears, schoolClasses } from "./academics";
import { studentEnrollments } from "./applications";
import { coachingCourses } from "./coaching";
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

/**
 * Finance configuration (Phase 15A.1, README §10.1-10.3, ADR-0017). Fee rules are DATA an owner edits: nothing in
 * application code knows an amount, a fee category or "monthly".
 *
 * Money is INTEGER PAISE in a bigint column (ADR-0002), never a float. The column is read as a JavaScript number,
 * which is exact up to 2^53; the CHECKs cap every amount far below that.
 */

/** Largest single amount: one crore rupees, in paise. A typing-mistake guard, not a business rule. */
export const MAX_AMOUNT_PAISE = 1_000_000_000;
export const CURRENCIES = ["INR"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const SCHEDULE_KINDS = ["one_time", "recurring"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

const NIL_UUID = sql.raw(`'00000000-0000-0000-0000-000000000000'::uuid`);

/** A fee category such as "Tuition fee" or "Admission fee". Institute-wide: finance is central (README §10.1). */
export const feeHeads = pgTable(
  "fee_heads",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("fee_heads_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("fee_heads_tenant_name_lower_key").on(
      t.tenantId,
      sql`lower(${t.name})`,
    ),
    check(
      "fee_heads_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 60`,
    ),
  ],
);

/**
 * How much of one fee head applies to whom, and how often. A structure belongs to one branch-program pair, and may be
 * narrowed to an academic year and to ONE class (school) or ONE course (coaching). Composite keys prove the class or
 * course sits in the same pair and branch.
 *
 * Schedule: `one_time`, or `recurring` every `interval_months` (1 = monthly, 3 = quarterly, 12 = annual, any other
 * whole number of months for a custom rhythm). `due_day` is the day of the month an instalment falls due (1-28, so it
 * exists in every month). Invoices (Phase 16) copy the amount; changing a structure never rewrites an invoice.
 */
export const feeStructures = pgTable(
  "fee_structures",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    feeHeadId: uuid("fee_head_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    academicYearId: uuid("academic_year_id"),
    classId: uuid("class_id"),
    courseId: uuid("course_id"),
    name: text("name").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    scheduleKind: text("schedule_kind").notNull(),
    intervalMonths: integer("interval_months"),
    dueDay: integer("due_day"),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("fee_structures_tenant_id_id_key").on(t.tenantId, t.id),
    // One ACTIVE structure per fee head and target. Archived ones are history and do not count.
    uniqueIndex("fee_structures_active_target_key")
      .on(
        t.tenantId,
        t.feeHeadId,
        t.branchProgramId,
        sql`coalesce(${t.academicYearId}, ${NIL_UUID})`,
        sql`coalesce(${t.classId}, ${NIL_UUID})`,
        sql`coalesce(${t.courseId}, ${NIL_UUID})`,
      )
      .where(sql`${t.archivedAt} IS NULL`),
    index("fee_structures_tenant_branch_idx").on(t.tenantId, t.branchId),
    foreignKey({
      name: "fee_structures_fee_head_fk",
      columns: [t.tenantId, t.feeHeadId],
      foreignColumns: [feeHeads.tenantId, feeHeads.id],
    }),
    foreignKey({
      name: "fee_structures_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "fee_structures_academic_year_fk",
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
    }),
    foreignKey({
      name: "fee_structures_class_fk",
      columns: [t.tenantId, t.classId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolClasses.tenantId,
        schoolClasses.id,
        schoolClasses.branchProgramId,
        schoolClasses.branchId,
      ],
    }),
    foreignKey({
      name: "fee_structures_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId, t.branchId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
        coachingCourses.branchId,
      ],
    }),
    check(
      "fee_structures_name_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 100`,
    ),
    check(
      "fee_structures_amount_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= ${sql.raw(String(MAX_AMOUNT_PAISE))}`,
    ),
    check("fee_structures_currency_valid", sql`${t.currency} IN ('INR')`),
    check(
      "fee_structures_one_target",
      sql`${t.classId} IS NULL OR ${t.courseId} IS NULL`,
    ),
    check(
      "fee_structures_schedule_valid",
      sql`(${t.scheduleKind} = 'one_time' AND ${t.intervalMonths} IS NULL)
          OR (${t.scheduleKind} = 'recurring' AND ${t.intervalMonths} IS NOT NULL AND ${t.intervalMonths} BETWEEN 1 AND 24)`,
    ),
    check(
      "fee_structures_due_day_valid",
      sql`${t.dueDay} IS NULL OR ${t.dueDay} BETWEEN 1 AND 28`,
    ),
  ],
);

/**
 * One fee account per enrollment (Phase 15B, README §10.2, ADR-0017). A student in School and Coaching has two
 * enrollments and so two accounts, which never mix even if one guardian pays for both. Opened inside the
 * enrollment-activation transaction; existing enrollments were backfilled by migration 0017. The composite key proves
 * the account's branch-program pair and branch are the enrollment's own. Rows never change and are never deleted:
 * invoices and payments (Phases 16-17) hang off them.
 */
export const feeAccounts = pgTable(
  "fee_accounts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enrollmentId: uuid("enrollment_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    currency: text("currency").notNull().default("INR"),
    openedAt: timestamp("opened_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    })
      .notNull()
      .defaultNow(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("fee_accounts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("fee_accounts_enrollment_key").on(t.tenantId, t.enrollmentId),
    index("fee_accounts_tenant_branch_idx").on(t.tenantId, t.branchId),
    foreignKey({
      name: "fee_accounts_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId, t.branchProgramId, t.branchId],
      foreignColumns: [
        studentEnrollments.tenantId,
        studentEnrollments.id,
        studentEnrollments.branchProgramId,
        studentEnrollments.branchId,
      ],
    }),
    check("fee_accounts_currency_valid", sql`${t.currency} IN ('INR')`),
  ],
);
