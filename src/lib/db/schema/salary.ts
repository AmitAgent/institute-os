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
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { users } from "./identity";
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
