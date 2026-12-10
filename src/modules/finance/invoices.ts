import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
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
  FeeAccountInactiveError,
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
 *   - a year, if set, must cover the month; a class, if set, must be the class the enrollment was placed in during the
 *     month (the earliest placement overlapping it); a course, if set, must be a course of a batch the enrollment was
 *     in during the month;
 *   - one_time: only if this account was never charged from that structure; recurring every N months: only in months
 *     N, 2N, ... after the anchor (the year's first month if the structure has a year, otherwise the month the
 *     enrollment began);
 *   - the most specific wins (class or course beats none, then year beats none). Two equally specific ones refuse the
 *     whole generation: the app never guesses an amount.
 */
const fa = schema.feeAccounts;
const inv = schema.feeInvoices;
const item = schema.feeInvoiceItems;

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

    const [existing] = await tx
      .select({ id: inv.id, invoiceNumber: inv.invoiceNumber })
      .from(inv)
      .where(
        and(
          eq(inv.tenantId, tenantId),
          eq(inv.feeAccountId, account.id),
          eq(inv.periodMonth, periodMonth),
        ),
      );
    if (existing) {
      return {
        status: "existing" as const,
        invoiceId: existing.id,
        invoiceNumber: existing.invoiceNumber,
      };
    }
    if (account.status !== "active") throw new FeeAccountInactiveError();
    if (monthIndex(period) < monthIndex(account.startPeriod)) {
      throw new FeePeriodInvalidError("before_enrollment");
    }

    // What the enrollment was in during the month: its first class placement, and every course it had a batch in.
    const from = sql`(${periodMonth}::timestamp at time zone ${timezone})`;
    const to = sql`(${nextMonth}::timestamp at time zone ${timezone})`;
    const p = schema.enrollmentPlacements;
    const [placement] = await tx
      .select({ classId: p.classId })
      .from(p)
      .where(
        and(
          eq(p.tenantId, tenantId),
          eq(p.enrollmentId, account.enrollmentId),
          sql`${p.placedAt} < ${to}`,
          sql`(${p.endedAt} is null or ${p.endedAt} > ${from})`,
        ),
      )
      .orderBy(asc(p.placedAt))
      .limit(1);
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
            and(eq(item.tenantId, tenantId), eq(item.feeAccountId, account.id)),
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
    const total = lines.reduce(
      (sum, l) => addPaise(sum, l.structure.amountPaise),
      0,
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
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_invoice.generated",
      resourceType: "fee_invoice",
      resourceId: created!.id,
      newValues: {
        invoiceNumber,
        feeAccountId: account.id,
        period,
        items: lines.length,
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

export type FeeInvoiceView = {
  id: string;
  invoiceNumber: string;
  feeAccountId: string;
  branchId: string;
  period: string;
  dueOn: string;
  createdAt: Date;
  totalPaise: number;
  items: {
    id: string;
    feeHeadId: string;
    feeStructureId: string;
    description: string;
    amountPaise: number;
    dueOn: string;
  }[];
};

function toSafeNumber(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new RangeError("amount out of range");
  return n;
}

/** Invoices with their items, in the person's branches. */
async function loadInvoices(
  db: DbExecutor,
  context: AccessContext,
  where: ReturnType<typeof and>,
): Promise<FeeInvoiceView[]> {
  const rows = await db
    .select({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeAccountId: inv.feeAccountId,
      branchId: inv.branchId,
      periodMonth: inv.periodMonth,
      dueOn: inv.dueOn,
      createdAt: inv.createdAt,
    })
    .from(inv)
    .where(
      and(
        eq(inv.tenantId, context.tenantId),
        branchVisibility(context, inv.branchId),
        where,
      ),
    )
    .orderBy(desc(inv.periodMonth), desc(inv.createdAt));
  if (rows.length === 0) return [];
  const items = await db
    .select({
      id: item.id,
      invoiceId: item.invoiceId,
      feeHeadId: item.feeHeadId,
      feeStructureId: item.feeStructureId,
      description: item.description,
      amountPaise: item.amountPaise,
      dueOn: item.dueOn,
    })
    .from(item)
    .where(
      and(
        eq(item.tenantId, context.tenantId),
        inArray(
          item.invoiceId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(item.dueOn), asc(item.description));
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
      }));
    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      feeAccountId: row.feeAccountId,
      branchId: row.branchId,
      period: row.periodMonth.slice(0, 7),
      dueOn: row.dueOn,
      createdAt: row.createdAt,
      totalPaise: own.reduce((sum, i) => addPaise(sum, i.amountPaise), 0),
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
  const [found] = await loadInvoices(db, context, and(eq(inv.id, id.data)));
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
  return loadInvoices(db, context, and(eq(inv.feeAccountId, id.data)));
}

export type FeeAccountBalance = {
  invoicedPaise: number;
  allocatedPaise: number;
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
      ),
    );
  const invoicedPaise = toSafeNumber(sum?.total);
  // Paise allocated from payments to this account's invoices. Payments and allocations arrive in 17A.2, which replaces
  // this zero with a sum over its allocations table; until then nothing can have been allocated.
  const allocatedPaise = 0;
  return {
    invoicedPaise,
    allocatedPaise,
    balancePaise: invoicedPaise - allocatedPaise,
  };
}
