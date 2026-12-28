import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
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
import { storedFiles } from "./files";
import { feeAccounts, feeInvoices, payments } from "./finance";
import { users } from "./identity";
import { branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

/**
 * Refunds, adjustments and expenses (Phase 42, ADR-0050). Money that leaves, or an amount the institute stops asking
 * for, is a new row: nothing financial is ever changed or deleted (triggers). Amounts are integer paise.
 */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const REFUND_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "cancelled",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * Money paid back to a family from the part of one payment that is not applied to an invoice (reverse an allocation
 * first to refund applied money). Requested by one member with `fees.refund`, decided by ANOTHER with
 * `fees.refund_approve`. A requested refund already holds its amount, so the payment cannot be allocated past it.
 * Distinct from a reversal, which undoes a wrongly recorded payment.
 */
export const feeRefunds = pgTable(
  "fee_refunds",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    paymentId: uuid("payment_id").notNull(),
    feeAccountId: uuid("fee_account_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    /** The day the money was (or will be) handed back, in the institute's time zone. */
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<RefundStatus>().notNull().default("requested"),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("fee_refunds_tenant_id_id_key").on(t.tenantId, t.id),
    index("fee_refunds_payment_idx").on(t.tenantId, t.paymentId),
    index("fee_refunds_status_idx").on(t.tenantId, t.status, t.createdAt),
    foreignKey({
      name: "fee_refunds_payment_fk",
      columns: [t.tenantId, t.paymentId],
      foreignColumns: [payments.tenantId, payments.id],
    }),
    foreignKey({
      name: "fee_refunds_account_fk",
      columns: [t.tenantId, t.feeAccountId, t.branchId],
      foreignColumns: [
        feeAccounts.tenantId,
        feeAccounts.id,
        feeAccounts.branchId,
      ],
    }),
    check(
      "fee_refunds_values_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND ${t.method} IN ('cash', 'upi', 'bank_transfer', 'cheque', 'online')
        AND (${t.method} = 'cash' OR ${t.reference} IS NOT NULL)
        AND (${t.reference} IS NULL OR char_length(${t.reference}) BETWEEN 1 AND 100)
        AND char_length(${t.reason}) BETWEEN 3 AND 500
        AND (${t.decisionNote} IS NULL OR char_length(${t.decisionNote}) BETWEEN 1 AND 500)`,
    ),
    check(
      "fee_refunds_status_valid",
      sql`${t.status} IN ('requested', 'approved', 'rejected', 'cancelled')
        AND (${t.status} = 'requested') = (${t.decidedAt} IS NULL)
        AND (${t.status} IN ('approved', 'rejected')) = (${t.decidedByUserId} IS NOT NULL)`,
    ),
    check(
      "fee_refunds_not_self",
      sql`${t.decidedByUserId} IS NULL OR ${t.decidedByUserId} <> ${t.requestedByUserId}`,
    ),
  ],
);

export const ADJUSTMENT_KINDS = ["write_off", "correction"] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

/**
 * An amount an invoice no longer asks for: a write-off (the institute gives it up) or a correction (it was charged by
 * mistake). Never more than the invoice still owes. Undone only by recording its reversal (once, with a reason).
 */
export const feeAdjustments = pgTable(
  "fee_adjustments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    invoiceId: uuid("invoice_id").notNull(),
    feeAccountId: uuid("fee_account_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind").$type<AdjustmentKind>().notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    reversedAt: timestamptz("reversed_at"),
    reversedByUserId: uuid("reversed_by_user_id").references(() => users.id),
    reversalReason: text("reversal_reason"),
  },
  (t) => [
    unique("fee_adjustments_tenant_id_id_key").on(t.tenantId, t.id),
    index("fee_adjustments_invoice_idx").on(t.tenantId, t.invoiceId),
    foreignKey({
      name: "fee_adjustments_invoice_fk",
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [feeInvoices.tenantId, feeInvoices.id],
    }),
    foreignKey({
      name: "fee_adjustments_account_fk",
      columns: [t.tenantId, t.feeAccountId, t.branchId],
      foreignColumns: [
        feeAccounts.tenantId,
        feeAccounts.id,
        feeAccounts.branchId,
      ],
    }),
    check(
      "fee_adjustments_values_valid",
      sql`${t.kind} IN ('write_off', 'correction')
        AND ${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND char_length(${t.reason}) BETWEEN 3 AND 500
        AND ((${t.reversedAt} IS NULL) = (${t.reversedByUserId} IS NULL))
        AND ((${t.reversedAt} IS NULL) = (${t.reversalReason} IS NULL))
        AND (${t.reversalReason} IS NULL OR char_length(${t.reversalReason}) BETWEEN 3 AND 500)`,
    ),
  ],
);

/** An institute's expense categories: rent, salaries, electricity, stationery... Archived, never deleted. */
export const expenseCategories = pgTable(
  "expense_categories",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("expense_categories_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("expense_categories_name_key").on(
      t.tenantId,
      sql`lower(${t.name})`,
    ),
    check(
      "expense_categories_name_valid",
      sql`btrim(${t.name}) = ${t.name} AND char_length(${t.name}) BETWEEN 1 AND 60`,
    ),
  ],
);

/**
 * Money the institute paid out: category, amount, method, who paid it, an optional bill (private file). A mistake is
 * voided with a reason (once), never edited or deleted.
 */
export const expenses = pgTable(
  "expenses",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    categoryId: uuid("category_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    /** Who handed the money over (a person's name or "Office"), as written. */
    paidBy: text("paid_by").notNull(),
    payee: text("payee"),
    note: text("note"),
    billFileId: uuid("bill_file_id"),
    /** A salary or a salary advance: only for people with `salary.read`, and voided on the Salary pages (ADR-0109). */
    salary: boolean("salary").notNull().default(false),
    idempotencyKey: text("idempotency_key").notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    voidedAt: timestamptz("voided_at"),
    voidedByUserId: uuid("voided_by_user_id").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    unique("expenses_tenant_id_id_key").on(t.tenantId, t.id),
    unique("expenses_idempotency_key").on(t.tenantId, t.idempotencyKey),
    index("expenses_paid_on_idx").on(t.tenantId, t.paidOn),
    foreignKey({
      name: "expenses_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "expenses_category_fk",
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [expenseCategories.tenantId, expenseCategories.id],
    }),
    foreignKey({
      name: "expenses_bill_fk",
      columns: [t.tenantId, t.billFileId],
      foreignColumns: [storedFiles.tenantId, storedFiles.id],
    }),
    check(
      "expenses_values_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND ${t.method} IN ('cash', 'upi', 'bank_transfer', 'cheque')
        AND (${t.method} = 'cash' OR ${t.reference} IS NOT NULL)
        AND (${t.reference} IS NULL OR char_length(${t.reference}) BETWEEN 1 AND 100)
        AND char_length(btrim(${t.paidBy})) BETWEEN 1 AND 100
        AND (${t.payee} IS NULL OR char_length(${t.payee}) BETWEEN 1 AND 100)
        AND (${t.note} IS NULL OR char_length(${t.note}) BETWEEN 1 AND 500)
        AND char_length(${t.idempotencyKey}) BETWEEN 8 AND 100
        AND ((${t.voidedAt} IS NULL) = (${t.voidedByUserId} IS NULL))
        AND ((${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL))
        AND (${t.voidReason} IS NULL OR char_length(${t.voidReason}) BETWEEN 3 AND 500)`,
    ),
  ],
);

export type FeeRefundRow = typeof feeRefunds.$inferSelect;
export type FeeAdjustmentRow = typeof feeAdjustments.$inferSelect;
export type ExpenseRow = typeof expenses.$inferSelect;
