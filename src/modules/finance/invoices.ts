import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { billingPlacement } from "./billing-placement";
import { concessionLines, concessionRulesFor } from "./concessions";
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
 *
 * Which structures apply to the account in a month, per fee head:
 *   - active (not archived), same branch-program pair as the enrollment;
 *   - a year, if set, must cover the month; a class, if set, must be the class the enrollment was placed in for the
 *     month (`billingPlacement`: the placement in the month's own academic year first); a course, if set, must be a
 *     course of a batch the enrollment was in during the month;
 *   - one_time: only if this account was never charged from that structure; recurring every N months: only in months
 *     N, 2N, ... after the anchor (the year's first month if the structure has a year, otherwise the month the
 *     enrollment began);
 *   - the most specific wins (class or course beats none, then year beats none). Two equally specific ones refuse the
 *     whole generation: the app never guesses an amount.
 */
const fa = schema.feeAccounts;
const inv = schema.feeInvoices;
const item = schema.feeInvoiceItems;
const cancellations = schema.feeInvoiceCancellations;

const INVOICE_PREFIX = "INV-";
const INVOICE_DIGITS = 6;
const MAX_MONTHS_AHEAD = 12;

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

/** "2026-05" → 2026*12 + 4. */
function monthIndex(period: string): number {
  const [y, m] = period.split("-").map(Number);
  return y! * 12 + (m! - 1);
}
function periodOf(index: number): string {
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function formatInvoiceNumber(sequence: number): string {
  return `${INVOICE_PREFIX}${String(sequence).padStart(INVOICE_DIGITS, "0")}`;
}

/** Takes the next invoice number inside the invoice's transaction (see `fee_invoice_counters`). */
async function issueInvoiceNumber(
  tx: DbTransaction,
  tenantId: string,
): Promise<string> {
  const counters = schema.feeInvoiceCounters;
  const [row] = await tx
    .insert(counters)
    .values({ tenantId, lastNumber: 1 })
    .onConflictDoUpdate({
      target: counters.tenantId,
      set: { lastNumber: sql`${counters.lastNumber} + 1` },
    })
    .returning({ sequence: counters.lastNumber });
  return formatInvoiceNumber(row!.sequence);
}

async function tenantTimezone(
  db: DbExecutor,
  tenantId: string,
): Promise<string> {
  const [row] = await db
    .select({ timezone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));
  return row?.timezone ?? "Asia/Kolkata";
}

type Candidate = {
  id: string;
  feeHeadId: string;
  feeHeadName: string;
  name: string;
  amountPaise: number;
  scheduleKind: string;
  intervalMonths: number | null;
  dueDay: number | null;
  classId: string | null;
  courseId: string | null;
  academicYearId: string | null;
  yearStartsOn: string | null;
  yearEndsOn: string | null;
};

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
  const periodMonth = `${period}-01`;
  const nextMonth = `${periodOf(monthIndex(period) + 1)}-01`;

  return db.transaction(async (tx) => {
    const e = schema.studentEnrollments;
    // Lock the account: parallel generations for it queue here, so only the first creates anything.
    const [account] = await tx
      .select({
        id: fa.id,
        branchId: fa.branchId,
        branchProgramId: fa.branchProgramId,
        enrollmentId: fa.enrollmentId,
        status: e.status,
        startPeriod: sql<string>`to_char(${e.activatedAt} at time zone ${timezone}, 'YYYY-MM')`,
      })
      .from(fa)
      .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
      .where(and(eq(fa.tenantId, tenantId), eq(fa.id, feeAccountId)))
      .for("update", { of: fa });
    if (!account || !canAccessBranch(context, account.branchId)) {
      throw new FinanceNotFoundError("fee account");
    }

    // The month's invoices so far: at most one live one, plus any cancelled revisions (16B).
    const monthInvoices = await tx
      .select({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        revision: inv.revision,
        cancelled: sql<boolean>`${cancelledSql(inv.tenantId, inv.id)}`,
      })
      .from(inv)
      .where(
        and(
          eq(inv.tenantId, tenantId),
          eq(inv.feeAccountId, account.id),
          eq(inv.periodMonth, periodMonth),
        ),
      )
      .orderBy(desc(inv.revision));
    const live = monthInvoices.find((row) => !row.cancelled);
    if (live) {
      return {
        status: "existing" as const,
        invoiceId: live.id,
        invoiceNumber: live.invoiceNumber,
      };
    }
    const revision = monthInvoices.length ? monthInvoices[0]!.revision + 1 : 0;
    if (account.status !== "active") throw new FeeAccountInactiveError();
    if (monthIndex(period) < monthIndex(account.startPeriod)) {
      throw new FeePeriodInvalidError("before_enrollment");
    }

    // What the enrollment was in during the month: its class (see billingPlacement), and every course it had a batch in.
    const from = sql`(${periodMonth}::timestamp at time zone ${timezone})`;
    const to = sql`(${nextMonth}::timestamp at time zone ${timezone})`;
    const p = schema.enrollmentPlacements;
    const ay = schema.academicYears;
    const placement = billingPlacement(
      await tx
        .select({
          classId: p.classId,
          inForce: sql<boolean>`(${p.endedAt} is null or ${p.endedAt} > ${from})`,
          yearStartsOn: ay.startsOn,
          yearEndsOn: ay.endsOn,
        })
        .from(p)
        .innerJoin(
          ay,
          and(eq(ay.tenantId, p.tenantId), eq(ay.id, p.academicYearId)),
        )
        .where(
          and(
            eq(p.tenantId, tenantId),
            eq(p.enrollmentId, account.enrollmentId),
            sql`${p.placedAt} < ${to}`,
          ),
        )
        .orderBy(asc(p.placedAt)),
      period,
    );
    const b = schema.enrollmentBatchAssignments;
    const courseRows = await tx
      .selectDistinct({ courseId: b.courseId })
      .from(b)
      .where(
        and(
          eq(b.tenantId, tenantId),
          eq(b.enrollmentId, account.enrollmentId),
          sql`${b.startedAt} < ${to}`,
          sql`(${b.endedAt} is null or ${b.endedAt} > ${from})`,
        ),
      );
    const courseIds = new Set(courseRows.map((r) => r.courseId));

    const s = schema.feeStructures;
    const h = schema.feeHeads;
    const y = schema.academicYears;
    const candidates: Candidate[] = await tx
      .select({
        id: s.id,
        feeHeadId: s.feeHeadId,
        feeHeadName: h.name,
        name: s.name,
        amountPaise: s.amountPaise,
        scheduleKind: s.scheduleKind,
        intervalMonths: s.intervalMonths,
        dueDay: s.dueDay,
        classId: s.classId,
        courseId: s.courseId,
        academicYearId: s.academicYearId,
        yearStartsOn: y.startsOn,
        yearEndsOn: y.endsOn,
      })
      .from(s)
      .innerJoin(h, and(eq(h.tenantId, s.tenantId), eq(h.id, s.feeHeadId)))
      .leftJoin(y, and(eq(y.tenantId, s.tenantId), eq(y.id, s.academicYearId)))
      .where(
        and(
          eq(s.tenantId, tenantId),
          eq(s.branchProgramId, account.branchProgramId),
          isNull(s.archivedAt),
          isNull(h.archivedAt),
        ),
      )
      .orderBy(asc(h.name), asc(s.id));

    const chargedOnce = new Set(
      (
        await tx
          .select({ id: item.feeStructureId })
          .from(item)
          .where(
            and(
              eq(item.tenantId, tenantId),
              eq(item.feeAccountId, account.id),
              // A one-time fee on a cancelled invoice was never really charged.
              sql`not ${cancelledSql(item.tenantId, item.invoiceId)}`,
            ),
          )
      ).map((r) => r.id),
    );

    const due = candidates.filter((c) => {
      if (c.academicYearId) {
        if (!c.yearStartsOn || !c.yearEndsOn) return false;
        const inYear =
          monthIndex(c.yearStartsOn.slice(0, 7)) <= monthIndex(period) &&
          periodMonth <= c.yearEndsOn;
        if (!inYear) return false;
      }
      if (c.classId && c.classId !== placement?.classId) return false;
      if (c.courseId && !courseIds.has(c.courseId)) return false;
      if (c.scheduleKind === "one_time") return !chargedOnce.has(c.id);
      const anchor = c.yearStartsOn
        ? c.yearStartsOn.slice(0, 7)
        : account.startPeriod;
      const offset = monthIndex(period) - monthIndex(anchor);
      return offset >= 0 && offset % (c.intervalMonths ?? 1) === 0;
    });

    const rank = (c: Candidate) =>
      (c.classId || c.courseId ? 2 : 0) + (c.academicYearId ? 1 : 0);
    const chosen: Candidate[] = [];
    for (const headId of new Set(due.map((c) => c.feeHeadId))) {
      const forHead = due.filter((c) => c.feeHeadId === headId);
      const best = Math.max(...forHead.map(rank));
      const top = forHead.filter((c) => rank(c) === best);
      if (top.length > 1)
        throw new FeeStructureConflictError(top[0]!.feeHeadName);
      chosen.push(top[0]!);
    }
    if (chosen.length === 0) return { status: "nothing_due" as const };

    const lines = chosen.map((c) => ({
      structure: c,
      dueOn: `${period}-${String(c.dueDay ?? 1).padStart(2, "0")}`,
    }));
    const dueOn = lines.map((l) => l.dueOn).sort()[0]!;
    // Approved concessions covering this month (Phase 43): negative lines, never below zero per head.
    const concessions = concessionLines(
      lines.map((l) => ({
        feeHeadId: l.structure.feeHeadId,
        amountPaise: l.structure.amountPaise,
      })),
      await concessionRulesFor(
        tx,
        tenantId,
        account.id,
        periodMonth,
        lines.map((l) => l.structure.feeHeadId),
      ),
    );
    const total = addPaise(
      lines.reduce((sum, l) => addPaise(sum, l.structure.amountPaise), 0),
      ...concessions.map((c) => c.amountPaise),
    );

    const invoiceNumber = await issueInvoiceNumber(tx, tenantId);
    const [created] = await tx
      .insert(inv)
      .values({
        tenantId,
        feeAccountId: account.id,
        branchId: account.branchId,
        invoiceNumber,
        periodMonth,
        revision,
        dueOn,
        issuedByUserId: context.userId,
      })
      .returning({ id: inv.id });
    await tx.insert(item).values(
      lines.map((l) => ({
        tenantId,
        invoiceId: created!.id,
        feeAccountId: account.id,
        periodMonth,
        feeHeadId: l.structure.feeHeadId,
        feeStructureId: l.structure.id,
        description: l.structure.name,
        amountPaise: l.structure.amountPaise,
        dueOn: l.dueOn,
      })),
    );
    if (concessions.length > 0) {
      const byHead = new Map(lines.map((l) => [l.structure.feeHeadId, l]));
      await tx.insert(item).values(
        concessions.map((c) => {
          const charge = byHead.get(c.feeHeadId)!;
          return {
            tenantId,
            invoiceId: created!.id,
            feeAccountId: account.id,
            periodMonth,
            feeHeadId: c.feeHeadId,
            feeStructureId: charge.structure.id,
            description: c.description,
            amountPaise: c.amountPaise,
            dueOn: charge.dueOn,
            kind: "concession" as const,
            concessionId: c.concessionId,
          };
        }),
      );
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_invoice.generated",
      resourceType: "fee_invoice",
      resourceId: created!.id,
      newValues: {
        invoiceNumber,
        feeAccountId: account.id,
        period,
        revision,
        items: lines.length,
        concessions: concessions.length,
        totalPaise: total,
      },
    });
    return {
      status: "created" as const,
      invoiceId: created!.id,
      invoiceNumber,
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
