import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  monthIndex,
  planBills,
  tenantTimezone,
  writeBills,
  writerBase,
} from "./billing";
import { schema, type Database } from "@/lib/db";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  adjustedByInvoice,
  allocatedByInvoice,
  allocatedForAccount,
  cancelledSql,
} from "./ledger";
import {
  FeeAccountInactiveError,
  InvoiceHasAdjustmentsError,
  InvoiceHasAllocationsError,
  constraintOf,
  FeePeriodInvalidError,
  FeeStructureConflictError,
  FinanceNotFoundError,
} from "./errors";
import { addPaise } from "./money";
import { idSchema } from "./validators";

/**
 * Invoices (Phase 16A, README §10.4, ADR-0018).
 *
 * `generateFeeInvoice` builds the invoice for ONE fee account and ONE month, on demand. It is idempotent: the account
 * row is locked for the transaction, and a second call for the same month returns the existing invoice and creates
 * nothing (the database backs this with unique keys). Items copy the structure's name and amount, so editing a
 * structure later never changes an issued invoice. Amounts are integer paise added exactly: there is no proration in
 * this phase, so nothing is ever rounded ("whole paise"). Months and due dates are in the institute's time zone.
 * The rules of which fees apply are in `./billing`, shared with billing a whole month (`./bills`).
 */
const fa = schema.feeAccounts;
const inv = schema.feeInvoices;
const item = schema.feeInvoiceItems;
const cancellations = schema.feeInvoiceCancellations;

export const MAX_MONTHS_AHEAD = 12;

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const generateSchema = z.object({
  feeAccountId: idSchema,
  period: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    periodSchema.optional(),
  ),
});

export type GenerateInvoiceInput = { feeAccountId: string; period?: string };
export type GenerateInvoiceResult =
  | { status: "created"; invoiceId: string; invoiceNumber: string }
  | { status: "existing"; invoiceId: string; invoiceNumber: string }
  | { status: "nothing_due" };

export async function generateFeeInvoice(
  db: Database,
  context: AccessContext,
  input: GenerateInvoiceInput,
): Promise<GenerateInvoiceResult> {
  assertCan(context, "fees.manage");
  const parsed = generateSchema.safeParse(input);
  if (!parsed.success) {
    if (!idSchema.safeParse(input.feeAccountId).success) {
      throw new FinanceNotFoundError("fee account");
    }
    throw new FeePeriodInvalidError("format");
  }
  const { feeAccountId } = parsed.data;
  const tenantId = context.tenantId;
  const timezone = await tenantTimezone(db, tenantId);
  const currentPeriod = await db
    .execute(
      sql`select to_char(now() at time zone ${timezone}, 'YYYY-MM') as p`,
    )
    .then((r) => (r.rows[0] as { p: string }).p);
  const period = parsed.data.period ?? currentPeriod;
  if (monthIndex(period) > monthIndex(currentPeriod) + MAX_MONTHS_AHEAD) {
    throw new FeePeriodInvalidError("too_far_ahead");
  }

  return db.transaction(async (tx) => {
    // Lock the account: parallel generations for it queue here, so only the first creates anything.
    const [account] = await tx
      .select({ id: fa.id, branchId: fa.branchId })
      .from(fa)
      .where(and(eq(fa.tenantId, tenantId), eq(fa.id, feeAccountId)))
      .for("update");
    if (!account || !canAccessBranch(context, account.branchId)) {
      throw new FinanceNotFoundError("fee account");
    }
    const planned = await planBills(tx, tenantId, period, [account.id], {
      timezone,
      lock: true,
    });
    const { plan } = planned[0]!;
    switch (plan.kind) {
      case "existing":
        return {
          status: "existing" as const,
          invoiceId: plan.invoiceId,
          invoiceNumber: plan.invoiceNumber,
        };
      case "inactive":
        throw new FeeAccountInactiveError();
      case "before_enrollment":
        throw new FeePeriodInvalidError("before_enrollment");
      case "conflict":
        throw new FeeStructureConflictError(plan.feeHeadName);
      case "no_fee":
      case "nothing_due":
        return { status: "nothing_due" as const };
    }
    const [made] = await writeBills(
      tx,
      { issuedByUserId: context.userId, ...writerBase(context) },
      period,
      planned,
    );
    return {
      status: "created" as const,
      invoiceId: made!.invoiceId,
      invoiceNumber: made!.invoiceNumber,
    };
  });
}

const cancelSchema = z.object({
  invoiceId: idSchema,
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(500, "Use at most 500 characters."),
});

export type CancelInvoiceInput = { invoiceId: string; reason: string };
export type CancelInvoiceResult = {
  status: "cancelled" | "already_cancelled";
};

/**
 * Cancels an invoice by adding a reversal row (16B, ADR-0019). The invoice and its items never change. Needs
 * `fees.manage` and the invoice's branch, and a reason. Cancelling an already cancelled invoice changes nothing. The
 * invoice row is locked, so a cancellation and anything that reads the invoice's state for a change queue up.
 */
export async function cancelFeeInvoice(
  db: Database,
  context: AccessContext,
  input: CancelInvoiceInput,
): Promise<CancelInvoiceResult> {
  assertCan(context, "fees.manage");
  if (!idSchema.safeParse(input.invoiceId).success) {
    throw new FinanceNotFoundError("invoice");
  }
  const { invoiceId, reason } = cancelSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: inv.id,
        branchId: inv.branchId,
        invoiceNumber: inv.invoiceNumber,
      })
      .from(inv)
      .where(and(eq(inv.tenantId, context.tenantId), eq(inv.id, invoiceId)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId)) {
      throw new FinanceNotFoundError("invoice");
    }
    const [already] = await tx
      .select({ id: cancellations.id })
      .from(cancellations)
      .where(
        and(
          eq(cancellations.tenantId, context.tenantId),
          eq(cancellations.invoiceId, row.id),
        ),
      );
    if (already) return { status: "already_cancelled" as const };
    await assertNothingAllocated(tx, context.tenantId, row.id);
    const [created] = await tx
      .insert(cancellations)
      .values({
        tenantId: context.tenantId,
        invoiceId: row.id,
        reason,
        cancelledByUserId: context.userId,
      })
      .returning({ id: cancellations.id })
      .catch((error: unknown) => {
        if (constraintOf(error) === "fee_invoice_cancellations_unallocated") {
          throw new InvoiceHasAllocationsError();
        }
        if (constraintOf(error) === "fee_invoice_cancellations_unadjusted") {
          throw new InvoiceHasAdjustmentsError();
        }
        throw error;
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_invoice.cancelled",
      resourceType: "fee_invoice",
      resourceId: row.id,
      newValues: {
        invoiceNumber: row.invoiceNumber,
        cancellationId: created!.id,
        reason,
      },
    });
    return { status: "cancelled" as const };
  });
}

/** Refuses to cancel an invoice that live payment allocations cover (17A.2). The caller holds the invoice lock. */
async function assertNothingAllocated(
  tx: DbTransaction,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  const allocated = await allocatedByInvoice(tx, tenantId, [invoiceId]);
  if ((allocated.get(invoiceId) ?? 0) > 0)
    throw new InvoiceHasAllocationsError();
}

export const INVOICE_STATUSES = [
  "unpaid",
  "partly_paid",
  "paid",
  "cancelled",
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export type FeeInvoiceView = {
  id: string;
  invoiceNumber: string;
  feeAccountId: string;
  branchId: string;
  branchName: string;
  programName: string;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
  period: string;
  revision: number;
  dueOn: string;
  createdAt: Date;
  totalPaise: number;
  /** Paise covered by live payment allocations. Zero for a cancelled invoice. */
  allocatedPaise: number;
  /** Paise written off or corrected by live adjustments (Phase 42). Zero for a cancelled invoice. */
  adjustedPaise: number;
  /** What is still owed on this invoice. Zero for a cancelled invoice. */
  outstandingPaise: number;
  status: InvoiceStatus;
  /** Past its due date (institute's time zone) with something still owed. */
  overdue: boolean;
  cancellation: {
    reason: string;
    cancelledAt: Date;
    cancelledByName: string;
  } | null;
  items: {
    id: string;
    feeHeadId: string;
    feeStructureId: string;
    description: string;
    amountPaise: number;
    dueOn: string;
    kind: "charge" | "concession";
  }[];
};

function toSafeNumber(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new RangeError("amount out of range");
  return n;
}

/** Today's date (YYYY-MM-DD) in the institute's time zone. */
export async function todayInInstitute(
  db: DbExecutor,
  tenantId: string,
): Promise<string> {
  const timezone = await tenantTimezone(db, tenantId);
  const result = await db.execute(
    sql`select to_char(now() at time zone ${timezone}, 'YYYY-MM-DD') as d`,
  );
  return (result.rows[0] as { d: string }).d;
}

export function invoiceStatus(
  cancelled: boolean,
  totalPaise: number,
  allocatedPaise: number,
  adjustedPaise = 0,
): InvoiceStatus {
  if (cancelled) return "cancelled";
  const settled = allocatedPaise + adjustedPaise;
  if (settled <= 0) return totalPaise <= 0 ? "paid" : "unpaid";
  return settled >= totalPaise ? "paid" : "partly_paid";
}

/** Invoices with their items, in the person's branches. */
async function loadInvoices(
  db: DbExecutor,
  context: AccessContext,
  where: SQL | undefined,
  limit = 500,
): Promise<FeeInvoiceView[]> {
  const e = schema.studentEnrollments;
  const st = schema.students;
  const br = schema.branches;
  const bp = schema.branchPrograms;
  const pr = schema.programs;
  const u = schema.users;
  const rows = await db
    .select({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeAccountId: inv.feeAccountId,
      branchId: inv.branchId,
      branchName: br.name,
      programName: pr.name,
      studentId: st.id,
      studentName: st.fullName,
      admissionNumber: st.admissionNumber,
      periodMonth: inv.periodMonth,
      revision: inv.revision,
      dueOn: inv.dueOn,
      createdAt: inv.createdAt,
      cancelReason: cancellations.reason,
      cancelledAt: cancellations.createdAt,
      cancelledByName: u.name,
    })
    .from(inv)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, inv.tenantId), eq(fa.id, inv.feeAccountId)),
    )
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .innerJoin(st, and(eq(st.tenantId, e.tenantId), eq(st.id, e.studentId)))
    .innerJoin(br, and(eq(br.tenantId, inv.tenantId), eq(br.id, inv.branchId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .leftJoin(
      cancellations,
      and(
        eq(cancellations.tenantId, inv.tenantId),
        eq(cancellations.invoiceId, inv.id),
      ),
    )
    .leftJoin(u, eq(u.id, cancellations.cancelledByUserId))
    .where(
      and(
        eq(inv.tenantId, context.tenantId),
        branchVisibility(context, inv.branchId),
        where,
      ),
    )
    .orderBy(desc(inv.periodMonth), desc(inv.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];
  const invoiceIds = rows.map((r) => r.id);
  const [items, allocated, adjusted, today] = await Promise.all([
    db
      .select({
        id: item.id,
        invoiceId: item.invoiceId,
        feeHeadId: item.feeHeadId,
        feeStructureId: item.feeStructureId,
        description: item.description,
        amountPaise: item.amountPaise,
        dueOn: item.dueOn,
        kind: item.kind,
      })
      .from(item)
      .where(
        and(
          eq(item.tenantId, context.tenantId),
          inArray(item.invoiceId, invoiceIds),
        ),
      )
      .orderBy(asc(item.dueOn), asc(item.kind), asc(item.description)),
    allocatedByInvoice(db, context.tenantId, invoiceIds),
    adjustedByInvoice(db, context.tenantId, invoiceIds),
    todayInInstitute(db, context.tenantId),
  ]);
  return rows.map((row) => {
    const own = items
      .filter((i) => i.invoiceId === row.id)
      .map((i) => ({
        id: i.id,
        feeHeadId: i.feeHeadId,
        feeStructureId: i.feeStructureId,
        description: i.description,
        amountPaise: i.amountPaise,
        dueOn: i.dueOn,
        kind: i.kind,
      }));
    const cancelled = row.cancelledAt !== null;
    const totalPaise = own.reduce((sum, i) => addPaise(sum, i.amountPaise), 0);
    const allocatedPaise = cancelled ? 0 : (allocated.get(row.id) ?? 0);
    const adjustedPaise = cancelled ? 0 : (adjusted.get(row.id) ?? 0);
    const outstandingPaise = cancelled
      ? 0
      : Math.max(0, totalPaise - allocatedPaise - adjustedPaise);
    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      feeAccountId: row.feeAccountId,
      branchId: row.branchId,
      branchName: row.branchName,
      programName: row.programName,
      studentId: row.studentId,
      studentName: row.studentName,
      admissionNumber: row.admissionNumber,
      period: row.periodMonth.slice(0, 7),
      revision: row.revision,
      dueOn: row.dueOn,
      createdAt: row.createdAt,
      totalPaise,
      allocatedPaise,
      adjustedPaise,
      outstandingPaise,
      status: invoiceStatus(
        cancelled,
        totalPaise,
        allocatedPaise,
        adjustedPaise,
      ),
      overdue: outstandingPaise > 0 && row.dueOn < today,
      cancellation:
        cancelled && row.cancelledAt
          ? {
              reason: row.cancelReason ?? "",
              cancelledAt: row.cancelledAt,
              cancelledByName: row.cancelledByName ?? "",
            }
          : null,
      items: own,
    };
  });
}

export async function getFeeInvoice(
  db: Database,
  context: AccessContext,
  invoiceId: string,
): Promise<FeeInvoiceView | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(invoiceId);
  if (!id.success) return null;
  const [found] = await loadInvoices(db, context, eq(inv.id, id.data));
  return found ?? null;
}

export async function listFeeInvoicesForAccount(
  db: Database,
  context: AccessContext,
  feeAccountId: string,
): Promise<FeeInvoiceView[]> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(feeAccountId);
  if (!id.success) return [];
  return loadInvoices(db, context, eq(inv.feeAccountId, id.data));
}

export const INVOICE_LIST_LIMIT = 200;

/**
 * Recent invoices across the person's branches, newest month first, for the invoice list screen. Optional filters:
 * a month (YYYY-MM) and a status. At most `INVOICE_LIST_LIMIT` rows.
 */
export async function listFeeInvoices(
  db: Database,
  context: AccessContext,
  filters: { period?: string; status?: string } = {},
): Promise<FeeInvoiceView[]> {
  assertCan(context, "fees.read");
  const period = periodSchema.safeParse(filters.period).success
    ? filters.period
    : undefined;
  const status = (INVOICE_STATUSES as readonly string[]).includes(
    filters.status ?? "",
  )
    ? (filters.status as InvoiceStatus)
    : undefined;
  const where = and(
    period ? eq(inv.periodMonth, `${period}-01`) : undefined,
    status === "cancelled"
      ? cancelledSql(inv.tenantId, inv.id)
      : status
        ? sql`not ${cancelledSql(inv.tenantId, inv.id)}`
        : undefined,
  );
  const rows = await loadInvoices(
    db,
    context,
    where,
    status && status !== "cancelled"
      ? INVOICE_LIST_LIMIT * 5
      : INVOICE_LIST_LIMIT,
  );
  return (status ? rows.filter((r) => r.status === status) : rows).slice(
    0,
    INVOICE_LIST_LIMIT,
  );
}

export type FeeAccountBalance = {
  /** Total of the account's live (not cancelled) invoices. */
  invoicedPaise: number;
  allocatedPaise: number;
  /** Written off or corrected (live adjustments, Phase 42). */
  adjustedPaise: number;
  /** What is still owed: invoiced minus what payments have been allocated to. Never stored, always computed. */
  balancePaise: number;
};

export async function getFeeAccountBalance(
  db: Database,
  context: AccessContext,
  feeAccountId: string,
): Promise<FeeAccountBalance | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(feeAccountId);
  if (!id.success) return null;
  const [account] = await db
    .select({ id: fa.id })
    .from(fa)
    .where(
      and(
        eq(fa.tenantId, context.tenantId),
        eq(fa.id, id.data),
        branchVisibility(context, fa.branchId),
      ),
    );
  if (!account) return null;
  const [sum] = await db
    .select({ total: sql<string>`coalesce(sum(${item.amountPaise}), 0)::text` })
    .from(item)
    .where(
      and(
        eq(item.tenantId, context.tenantId),
        eq(item.feeAccountId, account.id),
        sql`not ${cancelledSql(item.tenantId, item.invoiceId)}`,
      ),
    );
  const invoicedPaise = toSafeNumber(sum?.total);
  const allocatedPaise = await allocatedForAccount(
    db,
    context.tenantId,
    account.id,
  );
  const [adj] = await db
    .select({
      total: sql<string>`coalesce(sum(${schema.feeAdjustments.amountPaise}), 0)::text`,
    })
    .from(schema.feeAdjustments)
    .where(
      and(
        eq(schema.feeAdjustments.tenantId, context.tenantId),
        eq(schema.feeAdjustments.feeAccountId, account.id),
        sql`${schema.feeAdjustments.reversedAt} is null`,
      ),
    );
  const adjustedPaise = toSafeNumber(adj?.total);
  return {
    invoicedPaise,
    allocatedPaise,
    adjustedPaise,
    balancePaise: invoicedPaise - allocatedPaise - adjustedPaise,
  };
}

/** Every invoice of one student, across their fee accounts, in the person's branches (17A.2 allocation screen). */
export async function listFeeInvoicesForStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<FeeInvoiceView[]> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success) return [];
  return loadInvoices(db, context, eq(schema.students.id, id.data));
}
