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
import { createdAtColumn, idColumn } from "../conventions";
import { users } from "./identity";
import { expenses } from "./money-out";
import { branches } from "./organisation";
import { staff } from "./staff";
import { tenantIdColumn } from "./tenancy";

/**
 * What a staff member earns, from a month on (ADR-0109). A change is a new row: rows are never changed or deleted
 * (trigger), so what someone was paid can always be explained. Two rows for the same month mean the later `revision`
 * corrected the earlier one. Amounts are integer paise. No bank account numbers, here or anywhere.
 */
export const salarySetups = pgTable(
  "salary_setups",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    /** The first day of the first month this applies to. */
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    revision: integer("revision").notNull(),
    monthlyPaise: bigint("monthly_paise", { mode: "number" }).notNull(),
    /** The day of the NEXT month on which a month's salary is due. 1 to 28, so that every month has it. */
    payDay: integer("pay_day").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("salary_setups_tenant_id_id_key").on(t.tenantId, t.id),
    unique("salary_setups_revision_key").on(
      t.tenantId,
      t.staffId,
      t.effectiveFrom,
      t.revision,
    ),
    foreignKey({
      name: "salary_setups_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    check(
      "salary_setups_values_valid",
      sql`${t.monthlyPaise} > 0 AND ${t.monthlyPaise} <= 1000000000
        AND ${t.payDay} BETWEEN 1 AND 28 AND ${t.revision} >= 1
        AND extract(day from ${t.effectiveFrom}) = 1 AND ${t.effectiveFrom} >= DATE '2000-01-01'`,
    ),
  ],
);

export const SALARY_ITEM_KINDS = ["allowance", "deduction"] as const;
export type SalaryItemKind = (typeof SALARY_ITEM_KINDS)[number];

/** A fixed monthly allowance or deduction of one setup, such as travel or provident fund. Frozen with it. */
export const salarySetupItems = pgTable(
  "salary_setup_items",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    setupId: uuid("setup_id").notNull(),
    kind: text("kind").$type<SalaryItemKind>().notNull(),
    name: text("name").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    index("salary_setup_items_setup_idx").on(t.tenantId, t.setupId),
    foreignKey({
      name: "salary_setup_items_setup_fk",
      columns: [t.tenantId, t.setupId],
      foreignColumns: [salarySetups.tenantId, salarySetups.id],
    }),
    check(
      "salary_setup_items_values_valid",
      sql`${t.kind} IN ('allowance', 'deduction')
        AND btrim(${t.name}) = ${t.name} AND char_length(${t.name}) BETWEEN 1 AND 60
        AND ${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000 AND ${t.position} >= 0`,
    ),
  ],
);

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/** What one day of unpaid leave takes off: a share of the month's own days, or of a fixed 30 or 26. */
export const SALARY_DAY_RULES = ["calendar", "30", "26"] as const;
export type SalaryDayRule = (typeof SALARY_DAY_RULES)[number];

/** The owner's rule. No row means the calendar rule. */
export const salarySettings = pgTable(
  "salary_settings",
  {
    tenantId: tenantIdColumn().primaryKey(),
    dayRule: text("day_rule").$type<SalaryDayRule>().notNull(),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "salary_settings_day_rule_valid",
      sql`${t.dayRule} IN ('calendar', '30', '26')`,
    ),
  ],
);

export const SALARY_METHODS = ["cash", "upi", "bank_transfer"] as const;
export type SalaryMethod = (typeof SALARY_METHODS)[number];

/**
 * One paid salary: a full copy of how it was worked out, so that a slip never changes afterwards. One per person and
 * month that is not voided (unique index). It changes only by being voided, once (trigger). The money is the linked
 * expense; there is none when nothing was left to pay.
 */
export const salaries = pgTable(
  "salaries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    setupId: uuid("setup_id").notNull(),
    /** The first day of the month it is for. */
    month: date("month", { mode: "string" }).notNull(),
    staffName: text("staff_name").notNull(),
    dayRule: text("day_rule").$type<SalaryDayRule>().notNull(),
    monthDays: integer("month_days").notNull(),
    /** Days of the month between joining and leaving. */
    employedDays: integer("employed_days").notNull(),
    /** Half days without pay. */
    lostHalves: integer("lost_halves").notNull(),
    paidLeaveHalves: integer("paid_leave_halves").notNull(),
    monthlyPaise: bigint("monthly_paise", { mode: "number" }).notNull(),
    allowancesPaise: bigint("allowances_paise", { mode: "number" }).notNull(),
    /** Taken off because the person joined or left within the month. */
    notEmployedPaise: bigint("not_employed_paise", {
      mode: "number",
    }).notNull(),
    leavePaise: bigint("leave_paise", { mode: "number" }).notNull(),
    deductionsPaise: bigint("deductions_paise", { mode: "number" }).notNull(),
    advancePaise: bigint("advance_paise", { mode: "number" }).notNull(),
    netPaise: bigint("net_paise", { mode: "number" }).notNull(),
    method: text("method").$type<SalaryMethod>(),
    reference: text("reference"),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    expenseId: uuid("expense_id"),
    paidByUserId: uuid("paid_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    voidedAt: timestamptz("voided_at"),
    voidedByUserId: uuid("voided_by_user_id").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    unique("salaries_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("salaries_one_per_month")
      .on(t.tenantId, t.staffId, t.month)
      .where(sql`${t.voidedAt} IS NULL`),
    index("salaries_month_idx").on(t.tenantId, t.month),
    foreignKey({
      name: "salaries_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "salaries_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "salaries_setup_fk",
      columns: [t.tenantId, t.setupId],
      foreignColumns: [salarySetups.tenantId, salarySetups.id],
    }),
    foreignKey({
      name: "salaries_expense_fk",
      columns: [t.tenantId, t.expenseId],
      foreignColumns: [expenses.tenantId, expenses.id],
    }),
    check(
      "salaries_sum_valid",
      sql`${t.netPaise} = ${t.monthlyPaise} + ${t.allowancesPaise} - ${t.notEmployedPaise} - ${t.leavePaise} - ${t.deductionsPaise} - ${t.advancePaise}
        AND ${t.monthlyPaise} > 0 AND ${t.netPaise} >= 0
        AND LEAST(${t.allowancesPaise}, ${t.notEmployedPaise}, ${t.leavePaise}, ${t.deductionsPaise}, ${t.advancePaise}) >= 0`,
    ),
    check(
      "salaries_values_valid",
      sql`${t.dayRule} IN ('calendar', '30', '26') AND extract(day from ${t.month}) = 1
        AND ${t.monthDays} BETWEEN 28 AND 31 AND ${t.employedDays} BETWEEN 1 AND ${t.monthDays}
        AND ${t.lostHalves} BETWEEN 0 AND 62 AND ${t.paidLeaveHalves} BETWEEN 0 AND 62
        AND (${t.netPaise} > 0) = (${t.expenseId} IS NOT NULL) AND (${t.netPaise} > 0) = (${t.method} IS NOT NULL)
        AND (${t.method} IS NULL OR ${t.method} IN ('cash', 'upi', 'bank_transfer'))
        AND (${t.voidedAt} IS NULL) = (${t.voidedByUserId} IS NULL) AND (${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`,
    ),
  ],
);

/**
 * Money given before the salary is due, taken back in monthly instalments. What is still owed is worked out: the amount
 * less the recoveries of salaries that are not voided. It changes only by being cancelled, once (trigger).
 */
export const salaryAdvances = pgTable(
  "salary_advances",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    instalmentPaise: bigint("instalment_paise", { mode: "number" }).notNull(),
    /** The first day of the first month whose salary pays an instalment. */
    firstMonth: date("first_month", { mode: "string" }).notNull(),
    givenOn: date("given_on", { mode: "string" }).notNull(),
    method: text("method").$type<SalaryMethod>().notNull(),
    reference: text("reference"),
    expenseId: uuid("expense_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    givenByUserId: uuid("given_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    voidedAt: timestamptz("voided_at"),
    voidedByUserId: uuid("voided_by_user_id").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    unique("salary_advances_tenant_id_id_key").on(t.tenantId, t.id),
    unique("salary_advances_idempotency_key").on(t.tenantId, t.idempotencyKey),
    index("salary_advances_staff_idx").on(t.tenantId, t.staffId),
    foreignKey({
      name: "salary_advances_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "salary_advances_expense_fk",
      columns: [t.tenantId, t.expenseId],
      foreignColumns: [expenses.tenantId, expenses.id],
    }),
    check(
      "salary_advances_values_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND ${t.instalmentPaise} > 0 AND ${t.instalmentPaise} <= ${t.amountPaise}
        AND extract(day from ${t.firstMonth}) = 1 AND ${t.method} IN ('cash', 'upi', 'bank_transfer')
        AND (${t.voidedAt} IS NULL) = (${t.voidedByUserId} IS NULL) AND (${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`,
    ),
  ],
);

/** The part of an advance one salary took back. Frozen; it stops counting when its salary is voided. */
export const salaryAdvanceRecoveries = pgTable(
  "salary_advance_recoveries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    salaryId: uuid("salary_id").notNull(),
    advanceId: uuid("advance_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
  },
  (t) => [
    unique("salary_advance_recoveries_key").on(
      t.tenantId,
      t.salaryId,
      t.advanceId,
    ),
    index("salary_advance_recoveries_advance_idx").on(t.tenantId, t.advanceId),
    foreignKey({
      name: "salary_advance_recoveries_salary_fk",
      columns: [t.tenantId, t.salaryId],
      foreignColumns: [salaries.tenantId, salaries.id],
    }),
    foreignKey({
      name: "salary_advance_recoveries_advance_fk",
      columns: [t.tenantId, t.advanceId],
      foreignColumns: [salaryAdvances.tenantId, salaryAdvances.id],
    }),
    check("salary_advance_recoveries_positive", sql`${t.amountPaise} > 0`),
  ],
);
