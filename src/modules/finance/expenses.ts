import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  MONEY_OUT_METHODS,
  PAYMENT_METHODS,
  type MoneyOutMethod,
} from "@/lib/db/schema/finance";
import type { SalaryMethod } from "@/lib/db/schema/salary";
import { messages } from "@/lib/messages";
import type { StorageAdapter } from "@/integrations/storage/types";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import { signedFileLink, storeFile } from "@/modules/files/files";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  constraintOf,
  FinanceNotFoundError,
  IdempotencyKeyReusedError,
} from "./errors";
import { todayInInstitute } from "./invoices";
import { cancelledSql, reversedPaymentSql } from "./ledger";
import { addPaise } from "./money";
import type { DayRange, MonthRange } from "./reports";
import { amountSchema, idSchema } from "./validators";

/**
 * Expenses, the cashbook and money-out reports (Phase 42, ADR-0050).
 *
 * - Expenses (`expenses.record`): category, amount, method, who paid, payee, an optional bill kept as a private file.
 *   Idempotent on the form's key. A mistake is voided with a reason (`expenses.manage`), never edited or deleted.
 * - The cashbook (`expenses.read` and `fees.read`) shows, per day and method, money in (payments received, not
 *   reversed) and money out (expenses not voided, approved refunds). Every figure is a sum of recorded rows.
 * - Reconciliation lists each non-cash entry with its reference, to tick against the bank or UPI statement.
 * - Salaries and advances (ADR-0109) are expenses too. Every query here goes through `shownTo`, which leaves them out for
 *   people without `salary.read`: otherwise the Expenses page would tell them what each person earns.
 */
const ex = schema.expenses;
const cat = schema.expenseCategories;
const pay = schema.payments;
const ref = schema.feeRefunds;
const adj = schema.feeAdjustments;

/** The expenses of the institute this person may see: without `salary.read`, none that is a salary. */
const shownTo = (context: AccessContext) =>
  and(
    eq(ex.tenantId, context.tenantId),
    can(context, "salary.read") ? undefined : eq(ex.salary, false),
  );

export class ExpenseError extends Error {
  constructor(readonly reason: "category" | "branch" | "voided" | "salary") {
    super(
      {
        category: "Choose a category that exists and is not archived.",
        branch: "Choose one of your branches.",
        voided: "This expense is already voided.",
        salary: "This is a salary. Void it on the Salary page.",
      }[reason],
    );
    this.name = "ExpenseError";
  }
}

// ---------------------------------------------------------------- categories

const categoryName = z
  .string()
  .trim()
  .min(1, "Give the category a name.")
  .max(60, "Use at most 60 characters.");

export async function createExpenseCategory(
  db: Database,
  context: AccessContext,
  name: string,
): Promise<{ id: string }> {
  assertCan(context, "expenses.manage");
  const data = categoryName.parse(name);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(cat)
      .values({ tenantId: context.tenantId, name: data })
      .onConflictDoNothing()
      .returning({ id: cat.id });
    if (!row) {
      const [existing] = await tx
        .select({ id: cat.id })
        .from(cat)
        .where(
          and(
            eq(cat.tenantId, context.tenantId),
            sql`lower(${cat.name}) = lower(${data})`,
          ),
        );
      return { id: existing!.id };
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "expense_category.created",
      resourceType: "expense_category",
      resourceId: row.id,
      newValues: { name: data },
    });
    return row;
  });
}

export async function archiveExpenseCategory(
  db: Database,
  context: AccessContext,
  categoryId: string,
): Promise<void> {
  assertCan(context, "expenses.manage");
  const id = idSchema.safeParse(categoryId);
  if (!id.success) throw new ExpenseError("category");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(cat)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(cat.tenantId, context.tenantId),
          eq(cat.id, id.data),
          isNull(cat.archivedAt),
        ),
      )
      .returning({ id: cat.id });
    if (!row) return;
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "expense_category.archived",
      resourceType: "expense_category",
      resourceId: row.id,
    });
  });
}

export async function listExpenseCategories(
  db: Database,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<{ id: string; name: string; archived: boolean }[]> {
  assertCan(context, "expenses.read");
  const rows = await db
    .select({ id: cat.id, name: cat.name, archivedAt: cat.archivedAt })
    .from(cat)
    .where(
      and(
        eq(cat.tenantId, context.tenantId),
        options.includeArchived ? undefined : isNull(cat.archivedAt),
      ),
    )
    .orderBy(asc(cat.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    archived: !!r.archivedAt,
  }));
}

// ---------------------------------------------------------------- expenses

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max, `Use at most ${max} characters.`).optional(),
  );

export const expenseSchema = z
  .object({
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "Reload the page and try again.")
      .max(100, "Reload the page and try again."),
    branchId: idSchema,
    categoryId: idSchema,
    amount: amountSchema,
    method: z.enum(MONEY_OUT_METHODS, "Choose how it was paid."),
    reference: optionalText(100),
    paidOn: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day it was paid.")
        .optional(),
    ),
    paidBy: z
      .string()
      .trim()
      .min(1, "Who handed the money over?")
      .max(100, "Use at most 100 characters."),
    payee: optionalText(100),
    note: optionalText(500),
  })
  .superRefine((v, ctx) => {
    if (v.method !== "cash" && !v.reference)
      ctx.addIssue({
        code: "custom",
        path: ["reference"],
        message:
          "Enter the UPI, bank or cheque reference, so the expense can be matched to the statement.",
      });
  });
export type ExpenseInput = z.input<typeof expenseSchema>;

/** Records an expense, with its bill stored privately when one is attached. Audited. */
export async function recordExpense(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  input: ExpenseInput,
  bill?: { name: string; bytes: Uint8Array } | null,
): Promise<{ id: string; status: "created" | "existing" }> {
  assertCan(context, "expenses.record");
  const data = expenseSchema.parse(input);
  if (!canAccessBranch(context, data.branchId))
    throw new ExpenseError("branch");
  const today = await todayInInstitute(db, context.tenantId);
  const paidOn = data.paidOn ?? today;
  if (paidOn > today)
    throw new z.ZodError([
      {
        code: "custom",
        path: ["paidOn"],
        message: "An expense cannot be paid in the future.",
        input: paidOn,
      },
    ]);
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: ex.id,
        amountPaise: ex.amountPaise,
        categoryId: ex.categoryId,
      })
      .from(ex)
      .where(
        and(
          eq(ex.tenantId, context.tenantId),
          eq(ex.idempotencyKey, data.idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.amountPaise !== data.amount ||
        existing.categoryId !== data.categoryId
      )
        throw new IdempotencyKeyReusedError();
      return { id: existing.id, status: "existing" as const };
    }
    const [category] = await tx
      .select({ id: cat.id })
      .from(cat)
      .where(
        and(
          eq(cat.tenantId, context.tenantId),
          eq(cat.id, data.categoryId),
          isNull(cat.archivedAt),
        ),
      );
    if (!category) throw new ExpenseError("category");
    const file =
      bill && bill.bytes.byteLength > 0
        ? await storeFile(tx, storage, context, {
            purpose: "expense_bill",
            name: bill.name,
            bytes: bill.bytes,
          })
        : null;
    let row: { id: string } | undefined;
    try {
      [row] = await tx
        .insert(ex)
        .values({
          tenantId: context.tenantId,
          branchId: data.branchId,
          categoryId: category.id,
          amountPaise: data.amount,
          method: data.method,
          reference: data.reference ?? null,
          paidOn,
          paidBy: data.paidBy,
          payee: data.payee ?? null,
          note: data.note ?? null,
          billFileId: file?.id ?? null,
          idempotencyKey: data.idempotencyKey,
          recordedByUserId: context.userId,
        })
        .returning({ id: ex.id });
    } catch (error) {
      if (constraintOf(error) === "expenses_branch_fk")
        throw new ExpenseError("branch");
      throw error;
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "expense.recorded",
      resourceType: "expense",
      resourceId: row!.id,
      newValues: {
        amountPaise: data.amount,
        method: data.method,
        paidOn,
        categoryId: category.id,
        bill: Boolean(file),
      },
    });
    return { id: row!.id, status: "created" as const };
  });
}

/** Voids an expense recorded by mistake (`expenses.manage`, reason). The row stays. Audited. */
export async function voidExpense(
  db: Database,
  context: AccessContext,
  input: { expenseId: string; reason: string },
): Promise<void> {
  assertCan(context, "expenses.manage");
  const id = idSchema.safeParse(input.expenseId);
  if (!id.success) throw new FinanceNotFoundError("payment");
  const reason = z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(500)
    .parse(input.reason);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: ex.id,
        branchId: ex.branchId,
        voidedAt: ex.voidedAt,
        amountPaise: ex.amountPaise,
        salary: ex.salary,
      })
      .from(ex)
      .where(and(shownTo(context), eq(ex.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId))
      throw new FinanceNotFoundError("payment");
    if (row.salary) throw new ExpenseError("salary");
    if (row.voidedAt) throw new ExpenseError("voided");
    await tx
      .update(ex)
      .set({
        voidedAt: new Date(),
        voidedByUserId: context.userId,
        voidReason: reason,
      })
      .where(eq(ex.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "expense.voided",
      resourceType: "expense",
      resourceId: row.id,
      newValues: { amountPaise: row.amountPaise },
      reason,
    });
  });
}

/**
 * The expense of a salary or an advance, inside the caller's transaction; the salary module has checked everything. The
 * category "Salaries" is made on first use. No entry in the activity log here: the salary's own has no amount.
 */
export async function postSalaryExpense(
  tx: DbExecutor,
  context: AccessContext,
  input: {
    key: string;
    branchId: string;
    amountPaise: number;
    method: SalaryMethod;
    reference: string | null;
    paidOn: string;
    payee: string;
    note: string;
  },
): Promise<string> {
  assertCan(context, "salary.manage");
  const { key, ...values } = input;
  const name = messages.salary.category;
  await tx
    .insert(cat)
    .values({ tenantId: context.tenantId, name })
    .onConflictDoNothing();
  const [category] = await tx
    .select({ id: cat.id })
    .from(cat)
    .where(
      and(
        eq(cat.tenantId, context.tenantId),
        sql`lower(${cat.name}) = lower(${name})`,
      ),
    );
  const [user] = await tx
    .select({ name: schema.users.name })
    .from(schema.users)
    .where(eq(schema.users.id, context.userId));
  const [row] = await tx
    .insert(ex)
    .values({
      ...values,
      tenantId: context.tenantId,
      categoryId: category!.id,
      paidBy: user!.name.trim().slice(0, 100) || messages.salary.office,
      salary: true,
      idempotencyKey: key,
      recordedByUserId: context.userId,
    })
    .returning({ id: ex.id });
  return row!.id;
}

/** Voids the expense of a voided salary or advance, inside the caller's transaction. */
export async function voidSalaryExpense(
  tx: DbExecutor,
  context: AccessContext,
  expenseId: string,
  reason: string,
): Promise<void> {
  assertCan(context, "salary.manage");
  await tx
    .update(ex)
    .set({
      voidedAt: new Date(),
      voidedByUserId: context.userId,
      voidReason: reason,
    })
    .where(
      and(
        eq(ex.tenantId, context.tenantId),
        eq(ex.id, expenseId),
        eq(ex.salary, true),
      ),
    );
}

export type ExpenseView = {
  id: string;
  branchName: string;
  categoryName: string;
  amountPaise: number;
  method: MoneyOutMethod;
  reference: string | null;
  paidOn: string;
  paidBy: string;
  payee: string | null;
  note: string | null;
  hasBill: boolean;
  /** A salary or an advance: voided on the Salary pages. */
  salary: boolean;
  recordedByName: string;
  createdAt: Date;
  voided: { reason: string; at: Date; byName: string } | null;
};

export async function listExpenses(
  db: Database,
  context: AccessContext,
  range: DayRange,
  filter: { branchId?: string | null; categoryId?: string | null } = {},
): Promise<ExpenseView[]> {
  assertCan(context, "expenses.read");
  const br = schema.branches;
  const recorder = alias(schema.users, "recorder");
  const voider = alias(schema.users, "voider");
  const rows = await db
    .select({
      id: ex.id,
      branchName: br.name,
      categoryName: cat.name,
      amountPaise: ex.amountPaise,
      method: ex.method,
      reference: ex.reference,
      paidOn: ex.paidOn,
      paidBy: ex.paidBy,
      payee: ex.payee,
      note: ex.note,
      billFileId: ex.billFileId,
      salary: ex.salary,
      recordedByName: recorder.name,
      createdAt: ex.createdAt,
      voidedAt: ex.voidedAt,
      voidReason: ex.voidReason,
      voidedByName: voider.name,
    })
    .from(ex)
    .innerJoin(br, and(eq(br.tenantId, ex.tenantId), eq(br.id, ex.branchId)))
    .innerJoin(
      cat,
      and(eq(cat.tenantId, ex.tenantId), eq(cat.id, ex.categoryId)),
    )
    .innerJoin(recorder, eq(recorder.id, ex.recordedByUserId))
    .leftJoin(voider, eq(voider.id, ex.voidedByUserId))
    .where(
      and(
        shownTo(context),
        branchVisibility(context, ex.branchId),
        gte(ex.paidOn, range.from),
        lte(ex.paidOn, range.to),
        filter.branchId ? eq(ex.branchId, filter.branchId) : undefined,
        filter.categoryId ? eq(ex.categoryId, filter.categoryId) : undefined,
      ),
    )
    .orderBy(desc(ex.paidOn), desc(ex.createdAt))
    .limit(1000);
  return rows.map((r) => ({
    id: r.id,
    branchName: r.branchName,
    categoryName: r.categoryName,
    amountPaise: r.amountPaise,
    method: r.method as MoneyOutMethod,
    reference: r.reference,
    paidOn: r.paidOn,
    paidBy: r.paidBy,
    payee: r.payee,
    note: r.note,
    hasBill: r.billFileId !== null,
    salary: r.salary,
    recordedByName: r.recordedByName,
    createdAt: r.createdAt,
    voided: r.voidedAt
      ? {
          reason: r.voidReason ?? "",
          at: r.voidedAt,
          byName: r.voidedByName ?? "",
        }
      : null,
  }));
}

/** A five-minute link to an expense's bill (`expenses.read`, the expense's branch). Audited. */
export async function expenseBillLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  expenseId: string,
): Promise<string | null> {
  assertCan(context, "expenses.read");
  const id = idSchema.safeParse(expenseId);
  if (!id.success) return null;
  const [row] = await db
    .select({ branchId: ex.branchId, billFileId: ex.billFileId })
    .from(ex)
    .where(and(shownTo(context), eq(ex.id, id.data)));
  if (!row || !row.billFileId || !canAccessBranch(context, row.branchId))
    return null;
  return signedFileLink(db, storage, context, row.billFileId, "expense.bill");
}

// ---------------------------------------------------------------- cashbook and reconciliation

export const CASHBOOK_METHODS = [
  ...new Set([...PAYMENT_METHODS, ...MONEY_OUT_METHODS]),
] as MoneyOutMethod[];

export type CashbookDay = {
  day: string;
  byMethod: Record<MoneyOutMethod, { inPaise: number; outPaise: number }>;
  inPaise: number;
  outPaise: number;
};
export type Cashbook = {
  days: CashbookDay[];
  totals: CashbookDay["byMethod"];
  inPaise: number;
  outPaise: number;
};

const emptyMethods = (): CashbookDay["byMethod"] =>
  Object.fromEntries(
    CASHBOOK_METHODS.map((m) => [m, { inPaise: 0, outPaise: 0 }]),
  ) as CashbookDay["byMethod"];

function daysOf(range: DayRange): string[] {
  const out: string[] = [];
  const end = new Date(`${range.to}T00:00:00Z`);
  for (
    let d = new Date(`${range.from}T00:00:00Z`);
    d <= end;
    d.setUTCDate(d.getUTCDate() + 1)
  )
    out.push(d.toISOString().slice(0, 10));
  return out;
}

type Movement = {
  day: string;
  method: string;
  paise: number;
  direction: "in" | "out";
};

async function movements(
  db: Database,
  context: AccessContext,
  range: DayRange,
  branchId: string | null | undefined,
): Promise<Movement[]> {
  const byBranch = (column: AnyPgColumn) =>
    and(
      branchVisibility(context, column),
      branchId ? eq(column, branchId) : undefined,
    );
  const [ins, outs, refunds] = await Promise.all([
    db
      .select({
        day: pay.receivedOn,
        method: pay.method,
        paise: sql<string>`sum(${pay.amountPaise})::text`,
      })
      .from(pay)
      .where(
        and(
          eq(pay.tenantId, context.tenantId),
          gte(pay.receivedOn, range.from),
          lte(pay.receivedOn, range.to),
          sql`not ${reversedPaymentSql(pay.tenantId, pay.id)}`,
          byBranch(pay.branchId),
        ),
      )
      .groupBy(pay.receivedOn, pay.method),
    db
      .select({
        day: ex.paidOn,
        method: ex.method,
        paise: sql<string>`sum(${ex.amountPaise})::text`,
      })
      .from(ex)
      .where(
        and(
          shownTo(context),
          gte(ex.paidOn, range.from),
          lte(ex.paidOn, range.to),
          isNull(ex.voidedAt),
          byBranch(ex.branchId),
        ),
      )
      .groupBy(ex.paidOn, ex.method),
    db
      .select({
        day: ref.paidOn,
        method: ref.method,
        paise: sql<string>`sum(${ref.amountPaise})::text`,
      })
      .from(ref)
      .where(
        and(
          eq(ref.tenantId, context.tenantId),
          gte(ref.paidOn, range.from),
          lte(ref.paidOn, range.to),
          eq(ref.status, "approved"),
          byBranch(ref.branchId),
        ),
      )
      .groupBy(ref.paidOn, ref.method),
  ]);
  return [
    ...ins.map((r) => ({
      day: r.day,
      method: r.method,
      paise: Number(r.paise),
      direction: "in" as const,
    })),
    ...outs.map((r) => ({
      day: r.day,
      method: r.method,
      paise: Number(r.paise),
      direction: "out" as const,
    })),
    ...refunds.map((r) => ({
      day: r.day,
      method: r.method,
      paise: Number(r.paise),
      direction: "out" as const,
    })),
  ];
}

/** Money in and out per day and method. Every day of the range is listed. */
export async function dailyCashbook(
  db: Database,
  context: AccessContext,
  range: DayRange,
  filter: { branchId?: string | null } = {},
): Promise<Cashbook> {
  assertCan(context, "fees.read");
  assertCan(context, "expenses.read");
  const moves = await movements(db, context, range, filter.branchId);
  const days = daysOf(range).map((day) => {
    const byMethod = emptyMethods();
    let inPaise = 0;
    let outPaise = 0;
    for (const m of moves.filter((x) => x.day === day)) {
      const slot = byMethod[m.method as MoneyOutMethod];
      if (!slot) continue;
      if (m.direction === "in") {
        slot.inPaise = addPaise(slot.inPaise, m.paise);
        inPaise = addPaise(inPaise, m.paise);
      } else {
        slot.outPaise = addPaise(slot.outPaise, m.paise);
        outPaise = addPaise(outPaise, m.paise);
      }
    }
    return { day, byMethod, inPaise, outPaise };
  });
  const totals = emptyMethods();
  for (const d of days)
    for (const method of CASHBOOK_METHODS) {
      totals[method].inPaise = addPaise(
        totals[method].inPaise,
        d.byMethod[method].inPaise,
      );
      totals[method].outPaise = addPaise(
        totals[method].outPaise,
        d.byMethod[method].outPaise,
      );
    }
  return {
    days,
    totals,
    inPaise: days.reduce((s, d) => addPaise(s, d.inPaise), 0),
    outPaise: days.reduce((s, d) => addPaise(s, d.outPaise), 0),
  };
}

export type ReconciliationLine = {
  day: string;
  kind: "payment" | "refund" | "expense";
  direction: "in" | "out";
  method: MoneyOutMethod;
  reference: string | null;
  paise: number;
  /** Student for payments and refunds, category for expenses. */
  label: string;
};

/** Every entry of one method in the range, with its reference, to tick against the statement. */
export async function methodReconciliation(
  db: Database,
  context: AccessContext,
  range: DayRange,
  method: MoneyOutMethod,
  filter: { branchId?: string | null } = {},
): Promise<{ lines: ReconciliationLine[]; inPaise: number; outPaise: number }> {
  assertCan(context, "fees.read");
  assertCan(context, "expenses.read");
  if (!CASHBOOK_METHODS.includes(method))
    return { lines: [], inPaise: 0, outPaise: 0 };
  const st = schema.students;
  const branch = (column: AnyPgColumn) =>
    and(
      branchVisibility(context, column),
      filter.branchId ? eq(column, filter.branchId) : undefined,
    );
  const [payments, refunds, expenseRows] = await Promise.all([
    db
      .select({
        day: pay.receivedOn,
        reference: pay.reference,
        paise: pay.amountPaise,
        label: st.fullName,
      })
      .from(pay)
      .innerJoin(
        st,
        and(eq(st.tenantId, pay.tenantId), eq(st.id, pay.studentId)),
      )
      .where(
        and(
          eq(pay.tenantId, context.tenantId),
          eq(pay.method, method),
          gte(pay.receivedOn, range.from),
          lte(pay.receivedOn, range.to),
          sql`not ${reversedPaymentSql(pay.tenantId, pay.id)}`,
          branch(pay.branchId),
        ),
      ),
    db
      .select({
        day: ref.paidOn,
        reference: ref.reference,
        paise: ref.amountPaise,
        label: st.fullName,
      })
      .from(ref)
      .innerJoin(
        pay,
        and(eq(pay.tenantId, ref.tenantId), eq(pay.id, ref.paymentId)),
      )
      .innerJoin(
        st,
        and(eq(st.tenantId, pay.tenantId), eq(st.id, pay.studentId)),
      )
      .where(
        and(
          eq(ref.tenantId, context.tenantId),
          eq(ref.method, method),
          eq(ref.status, "approved"),
          gte(ref.paidOn, range.from),
          lte(ref.paidOn, range.to),
          branch(ref.branchId),
        ),
      ),
    db
      .select({
        day: ex.paidOn,
        reference: ex.reference,
        paise: ex.amountPaise,
        label: cat.name,
      })
      .from(ex)
      .innerJoin(
        cat,
        and(eq(cat.tenantId, ex.tenantId), eq(cat.id, ex.categoryId)),
      )
      .where(
        and(
          shownTo(context),
          eq(ex.method, method),
          isNull(ex.voidedAt),
          gte(ex.paidOn, range.from),
          lte(ex.paidOn, range.to),
          branch(ex.branchId),
        ),
      ),
  ]);
  const lines: ReconciliationLine[] = [
    ...payments.map((r) => ({
      ...r,
      kind: "payment" as const,
      direction: "in" as const,
      method,
    })),
    ...refunds.map((r) => ({
      ...r,
      kind: "refund" as const,
      direction: "out" as const,
      method,
    })),
    ...expenseRows.map((r) => ({
      ...r,
      kind: "expense" as const,
      direction: "out" as const,
      method,
    })),
  ].sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind));
  return {
    lines,
    inPaise: lines
      .filter((l) => l.direction === "in")
      .reduce((s, l) => addPaise(s, l.paise), 0),
    outPaise: lines
      .filter((l) => l.direction === "out")
      .reduce((s, l) => addPaise(s, l.paise), 0),
  };
}

export type MoneyOutMonth = {
  month: string;
  /** Concession lines on invoices of that month that are not cancelled (Phase 43). */
  concessionsPaise: number;
  refundsPaise: number;
  adjustmentsPaise: number;
  expensesPaise: number;
  /** Expenses by category name. */
  expensesByCategory: Record<string, number>;
};

/** Refunds (approved, by day paid), adjustments (live, by day made) and expenses (not voided) per month. */
export async function monthlyMoneyOut(
  db: Database,
  context: AccessContext,
  range: MonthRange,
): Promise<MoneyOutMonth[]> {
  assertCan(context, "fees.read");
  const from = `${range.from}-01`;
  const toEnd = sql`(${`${range.to}-01`}::date + interval '1 month')`;
  const tz = sql`coalesce((select timezone from tenant_settings where tenant_id = ${context.tenantId}), 'Asia/Kolkata')`;
  const item = schema.feeInvoiceItems;
  const inv = schema.feeInvoices;
  const [concessions, refunds, adjustments, expenseRows] = await Promise.all([
    db
      .select({
        month: sql<string>`to_char(${item.periodMonth}, 'YYYY-MM')`,
        paise: sql<string>`(-sum(${item.amountPaise}))::text`,
      })
      .from(item)
      .innerJoin(
        inv,
        and(eq(inv.tenantId, item.tenantId), eq(inv.id, item.invoiceId)),
      )
      .where(
        and(
          eq(item.tenantId, context.tenantId),
          eq(item.kind, "concession"),
          sql`${item.periodMonth} >= ${from}::date and ${item.periodMonth} < ${toEnd}`,
          sql`not ${cancelledSql(item.tenantId, item.invoiceId)}`,
          branchVisibility(context, inv.branchId),
        ),
      )
      .groupBy(sql`1`),
    db
      .select({
        month: sql<string>`to_char(${ref.paidOn}, 'YYYY-MM')`,
        paise: sql<string>`sum(${ref.amountPaise})::text`,
      })
      .from(ref)
      .where(
        and(
          eq(ref.tenantId, context.tenantId),
          eq(ref.status, "approved"),
          sql`${ref.paidOn} >= ${from}::date and ${ref.paidOn} < ${toEnd}`,
          branchVisibility(context, ref.branchId),
        ),
      )
      .groupBy(sql`1`),
    db
      .select({
        month: sql<string>`to_char(${adj.createdAt} at time zone ${tz}, 'YYYY-MM')`,
        paise: sql<string>`sum(${adj.amountPaise})::text`,
      })
      .from(adj)
      .where(
        and(
          eq(adj.tenantId, context.tenantId),
          isNull(adj.reversedAt),
          sql`(${adj.createdAt} at time zone ${tz})::date >= ${from}::date and (${adj.createdAt} at time zone ${tz})::date < ${toEnd}`,
          branchVisibility(context, adj.branchId),
        ),
      )
      .groupBy(sql`1`),
    can(context, "expenses.read")
      ? db
          .select({
            month: sql<string>`to_char(${ex.paidOn}, 'YYYY-MM')`,
            category: cat.name,
            paise: sql<string>`sum(${ex.amountPaise})::text`,
          })
          .from(ex)
          .innerJoin(
            cat,
            and(eq(cat.tenantId, ex.tenantId), eq(cat.id, ex.categoryId)),
          )
          .where(
            and(
              shownTo(context),
              isNull(ex.voidedAt),
              sql`${ex.paidOn} >= ${from}::date and ${ex.paidOn} < ${toEnd}`,
              branchVisibility(context, ex.branchId),
            ),
          )
          .groupBy(sql`1`, cat.name)
      : Promise.resolve([]),
  ]);
  const months: string[] = [];
  for (let m = range.from; m <= range.to;) {
    months.push(m);
    const [y, mo] = m.split("-").map(Number);
    const next = new Date(Date.UTC(y!, mo!, 1));
    m = next.toISOString().slice(0, 7);
  }
  return months.map((month) => {
    const byCategory: Record<string, number> = {};
    for (const r of expenseRows.filter((x) => x.month === month))
      byCategory[r.category] = addPaise(
        byCategory[r.category] ?? 0,
        Number(r.paise),
      );
    return {
      month,
      concessionsPaise: Number(
        concessions.find((r) => r.month === month)?.paise ?? 0,
      ),
      refundsPaise: Number(refunds.find((r) => r.month === month)?.paise ?? 0),
      adjustmentsPaise: Number(
        adjustments.find((r) => r.month === month)?.paise ?? 0,
      ),
      expensesPaise: Object.values(byCategory).reduce(
        (s, v) => addPaise(s, v),
        0,
      ),
      expensesByCategory: byCategory,
    };
  });
}

/** Records that someone exported a report: what and which range, never its rows. */
export async function auditExport(
  db: Database,
  context: AccessContext,
  report: string,
  params: Record<string, string | null | undefined>,
  rows?: number,
): Promise<void> {
  assertCan(context, "fees.export");
  await writeAuditLog(db, {
    ...auditBase(context),
    action: "report.exported",
    resourceType: "tenant",
    resourceId: context.tenantId,
    // Phase 54: who, when, which report and range, and how many rows (never the rows themselves).
    newValues:
      rows === undefined ? { report, ...params } : { report, ...params, rows },
  });
}

/** The person's branches, for the expense form and filters (`expenses.read`). */
export async function listExpenseBranches(
  db: Database,
  context: AccessContext,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "expenses.read");
  const br = schema.branches;
  return db
    .select({ id: br.id, name: br.name })
    .from(br)
    .where(
      and(
        eq(br.tenantId, context.tenantId),
        isNull(br.archivedAt),
        branchVisibility(context, br.id),
      ),
    )
    .orderBy(asc(br.name));
}
