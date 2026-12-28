import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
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
import { users } from "./identity";
import { students } from "./students";
import { branches, branchPrograms } from "./organisation";
import { tenantIdColumn, tenants } from "./tenancy";

/**
 * Finance configuration (Phase 15A.1, README §10.1-10.3, ADR-0017). Fee rules are DATA an owner edits: nothing in
 * application code knows an amount, a fee category or "monthly".
 *
 * Money is INTEGER PAISE in a bigint column (ADR-0002), never a float. The column is read as a JavaScript number,
 * which is exact up to 2^53; the CHECKs cap every amount far below that.
 */

/** Largest single amount: one crore rupees, in paise. A typing-mistake guard, not a business rule. */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const MAX_AMOUNT_PAISE = 1_000_000_000;
export const CURRENCIES = ["INR"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const INVOICE_ITEM_KINDS = ["charge", "concession"] as const;
export type InvoiceItemKind = (typeof INVOICE_ITEM_KINDS)[number];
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
    // Lets an invoice item prove the structure it was priced from belongs to the head it is filed under (Phase 16A).
    unique("fee_structures_tenant_id_head_key").on(
      t.tenantId,
      t.id,
      t.feeHeadId,
    ),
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
    // Lets an invoice carry the account's branch for branch scope, proven by its foreign key (Phase 16A).
    unique("fee_accounts_tenant_id_branch_key").on(
      t.tenantId,
      t.id,
      t.branchId,
    ),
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

/**
 * The last invoice number issued to each institute (Phase 16A). Same pattern as admission numbers: one atomic upsert
 * inside the invoice's transaction, so parallel generations get different numbers and a rollback uses none up.
 */
export const feeInvoiceCounters = pgTable(
  "fee_invoice_counters",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    lastNumber: integer("last_number").notNull().default(0),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("fee_invoice_counters_not_negative", sql`${t.lastNumber} >= 0`),
  ],
);

/**
 * One invoice per fee account and period (Phase 16A, ADR-0018). A period is a calendar month in the institute's time
 * zone, stored as its first day. The amount is NOT stored here: it is the sum of the items, so it cannot disagree with
 * them. Rows never change and are never deleted (triggers); cancelling (16B) adds a reversal instead.
 */
export const feeInvoices = pgTable(
  "fee_invoices",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    feeAccountId: uuid("fee_account_id").notNull(),
    /** The account's branch, so branch scope is a plain column. The composite key proves it. */
    branchId: uuid("branch_id").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    /**
     * 0 for a month's first invoice. Re-billing a month whose invoice was cancelled (16B) adds revision 1, 2, ...;
     * a trigger allows a new revision only when every earlier one is cancelled, so a month has one live invoice.
     */
    revision: integer("revision").notNull().default(0),
    /** The earliest due date of its items. */
    dueOn: date("due_on", { mode: "string" }).notNull(),
    issuedByUserId: uuid("issued_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("fee_invoices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("fee_invoices_tenant_id_account_period_key").on(
      t.tenantId,
      t.id,
      t.feeAccountId,
      t.periodMonth,
    ),
    unique("fee_invoices_number_key").on(t.tenantId, t.invoiceNumber),
    unique("fee_invoices_account_period_revision_key").on(
      t.tenantId,
      t.feeAccountId,
      t.periodMonth,
      t.revision,
    ),
    index("fee_invoices_tenant_branch_idx").on(t.tenantId, t.branchId),
    foreignKey({
      name: "fee_invoices_account_fk",
      columns: [t.tenantId, t.feeAccountId, t.branchId],
      foreignColumns: [
        feeAccounts.tenantId,
        feeAccounts.id,
        feeAccounts.branchId,
      ],
    }),
    check(
      "fee_invoices_period_is_month",
      sql`extract(day from ${t.periodMonth}) = 1`,
    ),
    check("fee_invoices_due_after_period", sql`${t.dueOn} >= ${t.periodMonth}`),
    check(
      "fee_invoices_number_length",
      sql`char_length(${t.invoiceNumber}) BETWEEN 1 AND 40`,
    ),
    check("fee_invoices_revision_valid", sql`${t.revision} >= 0`),
  ],
);

/**
 * Concessions (Phase 43, ADR-0051). An institute names its kinds (sibling, merit, staff child, hardship, scholarship,
 * one-time waiver); a concession gives one fee account a percentage or a fixed amount off one fee head, from a month,
 * until a month or until ended. It applies only once approved, and only to invoices generated after that: past
 * invoices never change. On an invoice it is a negative line, never more than the head's charge.
 */
export const CONCESSION_CATEGORIES = [
  "sibling",
  "merit",
  "staff_child",
  "hardship",
  "scholarship",
  "one_time_waiver",
] as const;
export type ConcessionCategory = (typeof CONCESSION_CATEGORIES)[number];
export const CONCESSION_BASES = ["percent", "fixed"] as const;
export type ConcessionBasis = (typeof CONCESSION_BASES)[number];
export const CONCESSION_STATUSES = [
  "proposed",
  "approved",
  "rejected",
  "cancelled",
  "ended",
] as const;
export type ConcessionStatus = (typeof CONCESSION_STATUSES)[number];

export const feeConcessionTypes = pgTable(
  "fee_concession_types",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    category: text("category").$type<ConcessionCategory>().notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("fee_concession_types_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("fee_concession_types_name_key").on(
      t.tenantId,
      sql`lower(${t.name})`,
    ),
    check(
      "fee_concession_types_values_valid",
      sql`char_length(btrim(${t.name})) BETWEEN 1 AND 60
        AND ${t.category} IN ('sibling', 'merit', 'staff_child', 'hardship', 'scholarship', 'one_time_waiver')`,
    ),
  ],
);

export const feeConcessions = pgTable(
  "fee_concessions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    feeAccountId: uuid("fee_account_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    typeId: uuid("type_id").notNull(),
    feeHeadId: uuid("fee_head_id").notNull(),
    basis: text("basis").$type<ConcessionBasis>().notNull(),
    /** Percent in basis points (1 to 10000) when basis is percent. */
    percentBp: integer("percent_bp"),
    /** Paise off each month when basis is fixed. */
    amountPaise: bigint("amount_paise", { mode: "number" }),
    fromMonth: date("from_month", { mode: "string" }).notNull(),
    /** Last month it applies to; null: until ended. */
    toMonth: date("to_month", { mode: "string" }),
    reason: text("reason").notNull(),
    status: text("status")
      .$type<ConcessionStatus>()
      .notNull()
      .default("proposed"),
    proposedByUserId: uuid("proposed_by_user_id")
      .notNull()
      .references(() => users.id),
    approvalRequestId: uuid("approval_request_id"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    endedByUserId: uuid("ended_by_user_id").references(() => users.id),
    endedAt: timestamptz("ended_at"),
    endReason: text("end_reason"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("fee_concessions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("fee_concessions_account_key").on(
      t.tenantId,
      t.id,
      t.feeAccountId,
      t.feeHeadId,
    ),
    index("fee_concessions_account_idx").on(
      t.tenantId,
      t.feeAccountId,
      t.status,
    ),
    foreignKey({
      name: "fee_concessions_account_fk",
      columns: [t.tenantId, t.feeAccountId],
      foreignColumns: [feeAccounts.tenantId, feeAccounts.id],
    }),
    foreignKey({
      name: "fee_concessions_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "fee_concessions_type_fk",
      columns: [t.tenantId, t.typeId],
      foreignColumns: [feeConcessionTypes.tenantId, feeConcessionTypes.id],
    }),
    foreignKey({
      name: "fee_concessions_head_fk",
      columns: [t.tenantId, t.feeHeadId],
      foreignColumns: [feeHeads.tenantId, feeHeads.id],
    }),
    check(
      "fee_concessions_values_valid",
      sql`${t.basis} IN ('percent', 'fixed')
        AND (${t.basis} = 'percent') = (${t.percentBp} IS NOT NULL)
        AND (${t.basis} = 'fixed') = (${t.amountPaise} IS NOT NULL)
        AND (${t.percentBp} IS NULL OR ${t.percentBp} BETWEEN 1 AND 10000)
        AND (${t.amountPaise} IS NULL OR (${t.amountPaise} > 0 AND ${t.amountPaise} <= ${sql.raw(String(MAX_AMOUNT_PAISE))}))
        AND extract(day from ${t.fromMonth}) = 1
        AND (${t.toMonth} IS NULL OR (extract(day from ${t.toMonth}) = 1 AND ${t.toMonth} >= ${t.fromMonth}))
        AND char_length(btrim(${t.reason})) BETWEEN 3 AND 500`,
    ),
    check(
      "fee_concessions_status_valid",
      sql`${t.status} IN ('proposed', 'approved', 'rejected', 'cancelled', 'ended')
        AND (${t.status} IN ('approved', 'rejected', 'ended')) = (${t.decidedByUserId} IS NOT NULL)
        AND ((${t.decidedByUserId} IS NULL) = (${t.decidedAt} IS NULL))
        AND (${t.decisionNote} IS NULL OR char_length(${t.decisionNote}) BETWEEN 1 AND 500)
        AND (${t.status} = 'ended') = (${t.endedAt} IS NOT NULL)
        AND ((${t.endedAt} IS NULL) = (${t.endedByUserId} IS NULL))
        AND ((${t.endedAt} IS NULL) = (${t.endReason} IS NULL))`,
    ),
  ],
);

/**
 * One line of an invoice: one fee head, priced from one structure, with the name and amount COPIED at generation so
 * later edits to the structure never change an issued invoice. The account and period are repeated so that the
 * database refuses a second charge for the same head in the same month for the same account.
 */
export const feeInvoiceItems = pgTable(
  "fee_invoice_items",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    invoiceId: uuid("invoice_id").notNull(),
    feeAccountId: uuid("fee_account_id").notNull(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    feeHeadId: uuid("fee_head_id").notNull(),
    feeStructureId: uuid("fee_structure_id").notNull(),
    description: text("description").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    /** `charge`, or `concession` (Phase 43): a negative line for one approved concession on the same head. */
    kind: text("kind").$type<InvoiceItemKind>().notNull().default("charge"),
    concessionId: uuid("concession_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("fee_invoice_items_tenant_id_id_key").on(t.tenantId, t.id),
    // One line per fee head on an invoice. With one live invoice per account and month (trigger), a head is charged
    // at most once a month; a cancelled invoice's lines stay as history.
    uniqueIndex("fee_invoice_items_invoice_head_key")
      .on(t.tenantId, t.invoiceId, t.feeHeadId)
      .where(sql`${t.kind} = 'charge'`),
    unique("fee_invoice_items_invoice_concession_key").on(
      t.tenantId,
      t.invoiceId,
      t.concessionId,
    ),
    foreignKey({
      name: "fee_invoice_items_concession_fk",
      columns: [t.tenantId, t.concessionId, t.feeAccountId, t.feeHeadId],
      foreignColumns: [
        feeConcessions.tenantId,
        feeConcessions.id,
        feeConcessions.feeAccountId,
        feeConcessions.feeHeadId,
      ],
    }),
    index("fee_invoice_items_invoice_idx").on(t.tenantId, t.invoiceId),
    index("fee_invoice_items_structure_idx").on(
      t.tenantId,
      t.feeAccountId,
      t.feeStructureId,
    ),
    foreignKey({
      name: "fee_invoice_items_invoice_fk",
      columns: [t.tenantId, t.invoiceId, t.feeAccountId, t.periodMonth],
      foreignColumns: [
        feeInvoices.tenantId,
        feeInvoices.id,
        feeInvoices.feeAccountId,
        feeInvoices.periodMonth,
      ],
    }),
    foreignKey({
      name: "fee_invoice_items_structure_fk",
      columns: [t.tenantId, t.feeStructureId, t.feeHeadId],
      foreignColumns: [
        feeStructures.tenantId,
        feeStructures.id,
        feeStructures.feeHeadId,
      ],
    }),
    check(
      "fee_invoice_items_amount_valid",
      sql`(${t.kind} = 'charge' AND ${t.concessionId} IS NULL AND ${t.amountPaise} > 0 AND ${t.amountPaise} <= ${sql.raw(String(MAX_AMOUNT_PAISE))})
        OR (${t.kind} = 'concession' AND ${t.concessionId} IS NOT NULL AND ${t.amountPaise} < 0 AND ${t.amountPaise} >= -${sql.raw(String(MAX_AMOUNT_PAISE))})`,
    ),
    check(
      "fee_invoice_items_description_length",
      sql`char_length(${t.description}) BETWEEN 1 AND 100`,
    ),
    check(
      "fee_invoice_items_due_after_period",
      sql`${t.dueOn} >= ${t.periodMonth}`,
    ),
  ],
);

/**
 * Cancelling an invoice (Phase 16B, ADR-0019): a reversal row, never a change to the invoice. At most one per invoice,
 * so cancelling twice is a no-op. A reason is required. The row never changes and is never deleted (trigger). A
 * cancelled invoice counts for nothing in the balance, and its month may be billed again as a new revision.
 */
export const feeInvoiceCancellations = pgTable(
  "fee_invoice_cancellations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    invoiceId: uuid("invoice_id").notNull(),
    reason: text("reason").notNull(),
    cancelledByUserId: uuid("cancelled_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("fee_invoice_cancellations_invoice_key").on(t.tenantId, t.invoiceId),
    foreignKey({
      name: "fee_invoice_cancellations_invoice_fk",
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [feeInvoices.tenantId, feeInvoices.id],
    }),
    check(
      "fee_invoice_cancellations_reason_valid",
      sql`btrim(${t.reason}) <> '' AND char_length(${t.reason}) <= 500`,
    ),
  ],
);

/** `online`: paid through the payment gateway from the parent portal (Phase 49, ADR-0057); never typed in by staff. */
export const PAYMENT_METHODS = [
  "cash",
  "upi",
  "bank_transfer",
  "online",
] as const;
/** What staff may choose when they record money they received themselves. */
export const STAFF_PAYMENT_METHODS = ["cash", "upi", "bank_transfer"] as const;
/** How money left the institute: a refund or an expense (Phase 42). */
export const MONEY_OUT_METHODS = [
  "cash",
  "upi",
  "bank_transfer",
  "cheque",
] as const;
export type MoneyOutMethod = (typeof MONEY_OUT_METHODS)[number];
/** A refund may also go back through the payment gateway, for an online payment only (Phase 49). */
export const REFUND_METHODS = [...MONEY_OUT_METHODS, "online"] as const;
export type RefundMethod = (typeof REFUND_METHODS)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * A payment received (Phase 17A.1, README §10.4, ADR-0020): cash, UPI or bank transfer, recorded by the person who
 * collected or confirmed it. It belongs to the fee account it was taken at (and so to that account's branch) and to the
 * account's student; allocations (17A.2) may spread it over that student's invoices in any of their accounts, while each
 * account's ledger stays separate. The idempotency key comes from the form the server rendered: a repeated submission
 * with the same key returns the stored payment and creates nothing. Rows never change and are never deleted
 * (triggers); a mistake is undone by a reversal (17B.1). Only the stored row is proof of payment.
 */
export const payments = pgTable(
  "payments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    feeAccountId: uuid("fee_account_id").notNull(),
    /** The account's branch, so branch scope is a plain column. The composite key proves it. */
    branchId: uuid("branch_id").notNull(),
    /** The account's student. A trigger proves it. */
    studentId: uuid("student_id").notNull(),
    method: text("method").notNull(),
    /** UPI transaction id, bank reference or cheque number. Required for UPI and bank transfer. */
    reference: text("reference"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    /** The day the money was received, in the institute's time zone. */
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    note: text("note"),
    idempotencyKey: text("idempotency_key").notNull(),
    collectedByUserId: uuid("collected_by_user_id")
      .notNull()
      .references(() => users.id),
    /** When the payment was confirmed (recorded). */
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("payments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payments_idempotency_key").on(t.tenantId, t.idempotencyKey),
    // Lets a receipt prove the amount and branch it copies are its payment's (Phase 18A.1).
    unique("payments_tenant_id_amount_branch_key").on(
      t.tenantId,
      t.id,
      t.amountPaise,
      t.branchId,
    ),
    index("payments_tenant_branch_idx").on(t.tenantId, t.branchId),
    index("payments_tenant_student_idx").on(t.tenantId, t.studentId),
    index("payments_tenant_account_idx").on(t.tenantId, t.feeAccountId),
    foreignKey({
      name: "payments_account_fk",
      columns: [t.tenantId, t.feeAccountId, t.branchId],
      foreignColumns: [
        feeAccounts.tenantId,
        feeAccounts.id,
        feeAccounts.branchId,
      ],
    }),
    foreignKey({
      name: "payments_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    check(
      "payments_method_valid",
      sql`${t.method} IN ('cash', 'upi', 'bank_transfer', 'online')`,
    ),
    check(
      "payments_reference_valid",
      sql`(${t.reference} IS NULL OR (btrim(${t.reference}) <> '' AND char_length(${t.reference}) <= 100))
          AND (${t.method} = 'cash' OR ${t.reference} IS NOT NULL)`,
    ),
    check(
      "payments_amount_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= ${sql.raw(String(MAX_AMOUNT_PAISE))}`,
    ),
    check("payments_currency_valid", sql`${t.currency} IN ('INR')`),
    check(
      "payments_note_length",
      sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`,
    ),
    check(
      "payments_idempotency_key_length",
      sql`char_length(${t.idempotencyKey}) BETWEEN 8 AND 100`,
    ),
  ],
);

/**
 * Part of a payment applied to one invoice (Phase 17A.2, ADR-0020). The invoice's account and month are repeated so the
 * composite key proves them, and so an account's allocations are a plain filter. A `BEFORE INSERT` trigger locks the
 * payment and then the invoice and refuses an allocation that would take more than is left of the payment or more than
 * is still owed on the invoice, one to a cancelled invoice, and one to another student's invoice: the database, not
 * only the service, keeps the money consistent. The idempotency key is the allocation request's, from the form. Rows
 * never change and are never deleted (triggers); a mistake is undone by a reversal (17B.1).
 */
export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    paymentId: uuid("payment_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    feeAccountId: uuid("fee_account_id").notNull(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    allocatedByUserId: uuid("allocated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("payment_allocations_tenant_id_id_key").on(t.tenantId, t.id),
    // Lets a receipt line prove the amount it copies is its allocation's (Phase 18A.1).
    unique("payment_allocations_tenant_id_payment_amount_key").on(
      t.tenantId,
      t.id,
      t.paymentId,
      t.amountPaise,
    ),
    unique("payment_allocations_tenant_id_payment_key").on(
      t.tenantId,
      t.id,
      t.paymentId,
    ),
    unique("payment_allocations_request_invoice_key").on(
      t.tenantId,
      t.idempotencyKey,
      t.invoiceId,
    ),
    index("payment_allocations_payment_idx").on(t.tenantId, t.paymentId),
    index("payment_allocations_invoice_idx").on(t.tenantId, t.invoiceId),
    index("payment_allocations_account_idx").on(t.tenantId, t.feeAccountId),
    foreignKey({
      name: "payment_allocations_payment_fk",
      columns: [t.tenantId, t.paymentId],
      foreignColumns: [payments.tenantId, payments.id],
    }),
    foreignKey({
      name: "payment_allocations_invoice_fk",
      columns: [t.tenantId, t.invoiceId, t.feeAccountId, t.periodMonth],
      foreignColumns: [
        feeInvoices.tenantId,
        feeInvoices.id,
        feeInvoices.feeAccountId,
        feeInvoices.periodMonth,
      ],
    }),
    check(
      "payment_allocations_amount_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= ${sql.raw(String(MAX_AMOUNT_PAISE))}`,
    ),
    check(
      "payment_allocations_idempotency_key_length",
      sql`char_length(${t.idempotencyKey}) BETWEEN 8 AND 100`,
    ),
  ],
);

/**
 * Reversing a payment (Phase 17B.1, ADR-0020): a row, never a change. At most one per payment. Reversing a payment also
 * reverses every live allocation of it in the same transaction (a deferred trigger checks none is left at commit), so
 * the invoices it paid owe again. Frozen by triggers.
 */
export const paymentReversals = pgTable(
  "payment_reversals",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    paymentId: uuid("payment_id").notNull(),
    reason: text("reason").notNull(),
    reversedByUserId: uuid("reversed_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("payment_reversals_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payment_reversals_tenant_id_payment_key").on(
      t.tenantId,
      t.id,
      t.paymentId,
    ),
    unique("payment_reversals_payment_key").on(t.tenantId, t.paymentId),
    foreignKey({
      name: "payment_reversals_payment_fk",
      columns: [t.tenantId, t.paymentId],
      foreignColumns: [payments.tenantId, payments.id],
    }),
    check(
      "payment_reversals_reason_valid",
      sql`btrim(${t.reason}) <> '' AND char_length(${t.reason}) <= 500`,
    ),
  ],
);

/**
 * Reversing one allocation (Phase 17B.1): on its own, to move money to another invoice, or as part of reversing its
 * payment (`payment_reversal_id`). At most one per allocation. The payment is repeated so the composite key proves it.
 * Frozen by triggers.
 */
export const paymentAllocationReversals = pgTable(
  "payment_allocation_reversals",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    allocationId: uuid("allocation_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    paymentReversalId: uuid("payment_reversal_id"),
    reason: text("reason").notNull(),
    reversedByUserId: uuid("reversed_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("payment_allocation_reversals_allocation_key").on(
      t.tenantId,
      t.allocationId,
    ),
    index("payment_allocation_reversals_payment_idx").on(
      t.tenantId,
      t.paymentId,
    ),
    foreignKey({
      name: "payment_allocation_reversals_allocation_fk",
      columns: [t.tenantId, t.allocationId, t.paymentId],
      foreignColumns: [
        paymentAllocations.tenantId,
        paymentAllocations.id,
        paymentAllocations.paymentId,
      ],
    }),
    foreignKey({
      name: "payment_allocation_reversals_payment_reversal_fk",
      columns: [t.tenantId, t.paymentReversalId, t.paymentId],
      foreignColumns: [
        paymentReversals.tenantId,
        paymentReversals.id,
        paymentReversals.paymentId,
      ],
    }),
    check(
      "payment_allocation_reversals_reason_valid",
      sql`btrim(${t.reason}) <> '' AND char_length(${t.reason}) <= 500`,
    ),
  ],
);

/** The last receipt number issued to each institute (Phase 18A.1). Same pattern as invoice numbers. */
export const receiptCounters = pgTable(
  "receipt_counters",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    lastNumber: integer("last_number").notNull().default(0),
    updatedAt: updatedAtColumn(),
  },
  (t) => [check("receipt_counters_not_negative", sql`${t.lastNumber} >= 0`)],
);

/**
 * The receipt for one payment (Phase 18A.1, README §10.6, ADR-0021). Exactly one per payment: issued in the payment's
 * own transaction, and a deferred trigger on `payments` refuses to commit a payment without one. The amount and branch
 * are copies, proved equal to the payment's by the composite key. A receipt is never changed or deleted; it is VOID
 * exactly when its payment is reversed (derived, so the two cannot disagree), and its number is never reused.
 */
export const receipts = pgTable(
  "receipts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    paymentId: uuid("payment_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receiptNumber: text("receipt_number").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /**
     * What the account still owed right after this payment (Phase 42, ADR-0050): invoiced minus adjustments minus
     * payments, plus refunds, at the moment the payment was recorded. Negative is an advance. Null on receipts issued
     * before Phase 42: they print without it. Never recomputed, so a reprint never changes.
     */
    balanceAfterPaise: bigint("balance_after_paise", { mode: "number" }),
    issuedByUserId: uuid("issued_by_user_id").references(() => users.id),
    /** When it was issued. */
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("receipts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receipts_tenant_id_payment_key").on(t.tenantId, t.id, t.paymentId),
    unique("receipts_payment_key").on(t.tenantId, t.paymentId),
    unique("receipts_number_key").on(t.tenantId, t.receiptNumber),
    index("receipts_tenant_branch_idx").on(t.tenantId, t.branchId),
    foreignKey({
      name: "receipts_payment_fk",
      columns: [t.tenantId, t.paymentId, t.amountPaise, t.branchId],
      foreignColumns: [
        payments.tenantId,
        payments.id,
        payments.amountPaise,
        payments.branchId,
      ],
    }),
    check(
      "receipts_number_length",
      sql`char_length(${t.receiptNumber}) BETWEEN 1 AND 40`,
    ),
    check("receipts_amount_valid", sql`${t.amountPaise} > 0`),
  ],
);

/**
 * One line of a receipt: one allocation of its payment to an invoice, added in the allocation's own transaction. The
 * composite keys prove the line's allocation belongs to the receipt's payment and copy its amount. A line whose
 * allocation is reversed shows as reversed (derived). Frozen by triggers.
 */
export const receiptLines = pgTable(
  "receipt_lines",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    receiptId: uuid("receipt_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    allocationId: uuid("allocation_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("receipt_lines_allocation_key").on(t.tenantId, t.allocationId),
    index("receipt_lines_receipt_idx").on(t.tenantId, t.receiptId),
    foreignKey({
      name: "receipt_lines_receipt_fk",
      columns: [t.tenantId, t.receiptId, t.paymentId],
      foreignColumns: [receipts.tenantId, receipts.id, receipts.paymentId],
    }),
    foreignKey({
      name: "receipt_lines_allocation_fk",
      columns: [t.tenantId, t.allocationId, t.paymentId, t.amountPaise],
      foreignColumns: [
        paymentAllocations.tenantId,
        paymentAllocations.id,
        paymentAllocations.paymentId,
        paymentAllocations.amountPaise,
      ],
    }),
  ],
);

/**
 * Billing a whole month (Phase 110, ADR-0106). The owner's switch for automatic bills and the day of the month they are
 * made. No row: off.
 */
export const feeBillingSettings = pgTable(
  "fee_billing_settings",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    automatic: boolean("automatic").notNull().default(false),
    /** 1 to 28, so that every month has it. */
    billingDay: integer("billing_day").notNull(),
    /** The first month the automatic run may bill: switching on never bills a day that has passed. */
    firstMonth: date("first_month", { mode: "string" }).notNull(),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "fee_billing_settings_valid",
      sql`${t.billingDay} BETWEEN 1 AND 28 AND extract(day from ${t.firstMonth}) = 1`,
    ),
  ],
);

export const BILLING_RUN_KINDS = ["automatic", "manual"] as const;
export type BillingRunKind = (typeof BILLING_RUN_KINDS)[number];

/**
 * One time a whole month was billed (Phase 110). Written in the same transaction as its invoices and never changed
 * (trigger). At most one automatic run exists per month, so a month is never billed automatically twice.
 */
export const feeBillingRuns = pgTable(
  "fee_billing_runs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    kind: text("kind").$type<BillingRunKind>().notNull(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    /** Who pressed the button; for an automatic run, who switched it on. */
    startedByUserId: uuid("started_by_user_id")
      .notNull()
      .references(() => users.id),
    invoices: integer("invoices").notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /** Students left out because no fee is set for them, or two fees clash. */
    noFee: integer("no_fee").notNull(),
    conflicts: integer("conflicts").notNull(),
    /** Missing fee accounts an automatic run opened before it billed. */
    accountsOpened: integer("accounts_opened").notNull().default(0),
    /** Active students a run left out because they had no fee account. */
    noAccount: integer("no_account").notNull().default(0),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("fee_billing_runs_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("fee_billing_runs_one_automatic_key")
      .on(t.tenantId, t.periodMonth)
      .where(sql`${t.kind} = 'automatic'`),
    index("fee_billing_runs_tenant_created_idx").on(t.tenantId, t.createdAt),
    check(
      "fee_billing_runs_valid",
      sql`${t.kind} IN ('automatic', 'manual') AND extract(day from ${t.periodMonth}) = 1
        AND ${t.invoices} >= 0 AND ${t.totalPaise} >= 0 AND ${t.noFee} >= 0 AND ${t.conflicts} >= 0`,
    ),
    check(
      "fee_billing_runs_accounts_valid",
      sql`${t.accountsOpened} >= 0 AND ${t.noAccount} >= 0`,
    ),
  ],
);
