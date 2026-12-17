import { and, between, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import { branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/db/schema/finance";
import { todayInInstitute } from "./invoices";
import {
  adjustedSql,
  cancelledSql,
  liveAllocationSql,
  reversedPaymentSql,
} from "./ledger";
import { addPaise } from "./money";

/**
 * Finance reports (Phase 18B, README §10.6, ADR-0023). Read-only, computed from the stored rows on every request and
 * never stored. Needs `fees.read`; a person limited to some branches sees only those branches' rows, so the totals are
 * totals of what they may see.
 *
 * - Collections count a payment on the day it was received (`received_on`, a calendar day in the institute's time
 *   zone) and leave out reversed payments; the reversed ones in the range are shown separately.
 * - Outstanding is as of today: every live (not cancelled) invoice's items minus its live allocations.
 */
const pay = schema.payments;

export const MAX_DAILY_DAYS = 93;
export const MAX_MONTHS = 24;

export type DayRange = { from: string; to: string };
export type MonthRange = { from: string; to: string };

export class ReportRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportRangeError";
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return date.toISOString().slice(0, 10) === day;
}
function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / 86_400_000;
}
function monthIndex(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return y! * 12 + (m! - 1);
}
function monthOf(index: number): string {
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/**
 * A day range from query-string values, defaulting to the 1st of this month to today. Throws ReportRangeError for a
 * malformed or reversed range, or one longer than `maxDays`.
 */
export function parseDayRange(
  input: { from?: string; to?: string },
  today: string,
  maxDays = MAX_DAILY_DAYS,
): DayRange {
  const from = input.from || `${today.slice(0, 7)}-01`;
  const to = input.to || today;
  if (!isRealDay(from) || !isRealDay(to)) {
    throw new ReportRangeError("Enter dates as YYYY-MM-DD.");
  }
  if (from > to) throw new ReportRangeError("The start is after the end.");
  if (dayNumber(to) - dayNumber(from) + 1 > maxDays) {
    throw new ReportRangeError(`Choose at most ${maxDays} days.`);
  }
  return { from, to };
}

/** A month range (YYYY-MM), defaulting to the last 12 months up to this one. At most MAX_MONTHS months. */
export function parseMonthRange(
  input: { from?: string; to?: string },
  today: string,
): MonthRange {
  const thisMonth = today.slice(0, 7);
  const to = input.to || thisMonth;
  const from = input.from || monthOf(monthIndex(to) - 11);
  const valid = (m: string) =>
    MONTH.test(m) && Number(m.slice(5)) >= 1 && Number(m.slice(5)) <= 12;
  if (!valid(from) || !valid(to)) {
    throw new ReportRangeError("Enter months as YYYY-MM.");
  }
  if (from > to) throw new ReportRangeError("The start is after the end.");
  if (monthIndex(to) - monthIndex(from) + 1 > MAX_MONTHS) {
    throw new ReportRangeError(`Choose at most ${MAX_MONTHS} months.`);
  }
  return { from, to };
}

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
}

function toSafeNumber(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new RangeError("amount out of range");
  return n;
}

function visible(context: AccessContext, column: AnyPgColumn): SQL {
  return branchVisibility(context, column) ?? sql`true`;
}

/**
 * Optional narrowing by branch and program (Phase 28 dashboard). It only narrows: branch scope still applies. The
 * report screens pass nothing, so the dashboard and the reports run the same query.
 */
export type ReportFilter = {
  branchId?: string | null;
  programId?: string | null;
};

/** Payments of fee accounts in the program: an uncorrelated subquery, safe inside a one-table select. */
function paymentFilter(filter: ReportFilter): SQL {
  const fa = schema.feeAccounts;
  const bp = schema.branchPrograms;
  return (
    and(
      filter.branchId ? eq(pay.branchId, filter.branchId) : undefined,
      filter.programId
        ? sql`${pay.feeAccountId} in (select ${fa.id} from ${fa} join ${bp} on ${bp.tenantId} = ${fa.tenantId} and ${bp.id} = ${fa.branchProgramId} where ${bp.programId} = ${filter.programId})`
        : undefined,
    ) ?? sql`true`
  );
}

export type CollectionRow = { key: string; count: number; totalPaise: number };
export type CollectionsReport = {
  range: DayRange;
  timeZone: string;
  rows: CollectionRow[];
  total: { count: number; totalPaise: number };
  /** Payments received in the range and later reversed: not in the rows or the total. */
  reversed: { count: number; totalPaise: number };
};

async function collections(
  db: Database,
  context: AccessContext,
  range: DayRange,
  keySql: SQL<string>,
  filter: ReportFilter = {},
): Promise<{
  rows: CollectionRow[];
  reversed: { count: number; totalPaise: number };
}> {
  const inRange = and(
    eq(pay.tenantId, context.tenantId),
    between(pay.receivedOn, range.from, range.to),
    visible(context, pay.branchId),
    paymentFilter(filter),
  );
  const isReversed = reversedPaymentSql(pay.tenantId, pay.id);
  const rows = await db
    .select({
      key: keySql,
      count: sql<string>`count(*)::text`,
      total: sql<string>`coalesce(sum(${pay.amountPaise}), 0)::text`,
    })
    .from(pay)
    .where(and(inRange, sql`not ${isReversed}`))
    .groupBy(keySql)
    .orderBy(keySql);
  const [reversed] = await db
    .select({
      count: sql<string>`count(*)::text`,
      total: sql<string>`coalesce(sum(${pay.amountPaise}), 0)::text`,
    })
    .from(pay)
    .where(and(inRange, isReversed));
  return {
    rows: rows.map((r) => ({
      key: r.key,
      count: Number(r.count),
      totalPaise: toSafeNumber(r.total),
    })),
    reversed: {
      count: Number(reversed?.count ?? 0),
      totalPaise: toSafeNumber(reversed?.total),
    },
  };
}

function totalOf(rows: { count: number; totalPaise: number }[]) {
  return rows.reduce(
    (sum, r) => ({
      count: sum.count + r.count,
      totalPaise: addPaise(sum.totalPaise, r.totalPaise),
    }),
    { count: 0, totalPaise: 0 },
  );
}

async function institute(db: Database, context: AccessContext) {
  const [settings] = await db
    .select({ timeZone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, context.tenantId));
  return {
    timeZone: settings?.timeZone ?? "Asia/Kolkata",
    today: await todayInInstitute(db, context.tenantId),
  };
}

/** Today's date in the institute's time zone, for defaults on the report screen. */
export async function reportToday(
  db: Database,
  context: AccessContext,
): Promise<string> {
  assertCan(context, "fees.read");
  return (await institute(db, context)).today;
}

/** Collections per day received, every day of the range listed (zero days included). */
export async function dailyCollections(
  db: Database,
  context: AccessContext,
  range: DayRange,
  filter: ReportFilter = {},
): Promise<CollectionsReport> {
  assertCan(context, "fees.read");
  const { timeZone } = await institute(db, context);
  const { rows, reversed } = await collections(
    db,
    context,
    range,
    sql<string>`${pay.receivedOn}::text`,
    filter,
  );
  const byDay = new Map(rows.map((r) => [r.key, r]));
  const all: CollectionRow[] = [];
  for (let n = dayNumber(range.from); n <= dayNumber(range.to); n++) {
    const day = new Date(n * 86_400_000).toISOString().slice(0, 10);
    all.push(byDay.get(day) ?? { key: day, count: 0, totalPaise: 0 });
  }
  return { range, timeZone, rows: all, total: totalOf(all), reversed };
}

/** Collections per month received (YYYY-MM keys), every month of the range listed. */
export async function monthlyCollections(
  db: Database,
  context: AccessContext,
  months: MonthRange,
): Promise<CollectionsReport> {
  assertCan(context, "fees.read");
  const { timeZone } = await institute(db, context);
  const range = { from: `${months.from}-01`, to: lastDayOfMonth(months.to) };
  const { rows, reversed } = await collections(
    db,
    context,
    range,
    sql<string>`to_char(${pay.receivedOn}, 'YYYY-MM')`,
  );
  const byMonth = new Map(rows.map((r) => [r.key, r]));
  const all: CollectionRow[] = [];
  for (let i = monthIndex(months.from); i <= monthIndex(months.to); i++) {
    const month = monthOf(i);
    all.push(byMonth.get(month) ?? { key: month, count: 0, totalPaise: 0 });
  }
  return { range, timeZone, rows: all, total: totalOf(all), reversed };
}

/** Collections in the range per payment method; every method listed. */
export async function collectionsByMethod(
  db: Database,
  context: AccessContext,
  range: DayRange,
): Promise<
  Omit<CollectionsReport, "rows"> & {
    rows: (CollectionRow & { key: PaymentMethod })[];
  }
> {
  assertCan(context, "fees.read");
  const { timeZone } = await institute(db, context);
  const { rows, reversed } = await collections(
    db,
    context,
    range,
    sql<string>`${pay.method}::text`,
  );
  const byMethod = new Map(rows.map((r) => [r.key, r]));
  const all = PAYMENT_METHODS.map((method) => ({
    count: byMethod.get(method)?.count ?? 0,
    totalPaise: byMethod.get(method)?.totalPaise ?? 0,
    key: method,
  }));
  return { range, timeZone, rows: all, total: totalOf(all), reversed };
}

export type OutstandingRow = {
  branchId: string;
  branchName: string;
  programId: string;
  programName: string;
  /** Live invoices with something still to pay. */
  openInvoices: number;
  billedPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  /** The part of outstanding whose due date is before today. */
  overduePaise: number;
};
export type OutstandingReport = {
  asOf: string;
  timeZone: string;
  rows: OutstandingRow[];
  total: Omit<
    OutstandingRow,
    "branchId" | "branchName" | "programId" | "programName"
  >;
};

/** What is still owed on live invoices, per branch and program, as of today. */
export async function outstandingByBranchProgram(
  db: Database,
  context: AccessContext,
  filter: ReportFilter = {},
): Promise<OutstandingReport> {
  assertCan(context, "fees.read");
  const { timeZone, today } = await institute(db, context);
  const inv = schema.feeInvoices;
  const item = schema.feeInvoiceItems;
  const alloc = schema.paymentAllocations;
  const fa = schema.feeAccounts;
  const bp = schema.branchPrograms;
  const br = schema.branches;
  const pr = schema.programs;
  const billed = sql<string>`(select coalesce(sum(${item.amountPaise}), 0) from ${item} where ${item.tenantId} = ${inv.tenantId} and ${item.invoiceId} = ${inv.id})`;
  // Paid here includes live adjustments (write-offs, corrections, Phase 42): what the invoice no longer asks for.
  const paid = sql<string>`((select coalesce(sum(${alloc.amountPaise}), 0) from ${alloc} where ${alloc.tenantId} = ${inv.tenantId} and ${alloc.invoiceId} = ${inv.id} and ${liveAllocationSql()}) + ${adjustedSql(inv.tenantId, inv.id)})`;
  const perInvoice = db
    .select({
      branchId: inv.branchId,
      programId: bp.programId,
      dueOn: inv.dueOn,
      billed: sql<string>`${billed}`.as("billed"),
      paid: sql<string>`${paid}`.as("paid"),
    })
    .from(inv)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, inv.tenantId), eq(fa.id, inv.feeAccountId)),
    )
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .where(
      and(
        eq(inv.tenantId, context.tenantId),
        sql`not ${cancelledSql(inv.tenantId, inv.id)}`,
        visible(context, inv.branchId),
        filter.branchId ? eq(inv.branchId, filter.branchId) : undefined,
        filter.programId ? eq(bp.programId, filter.programId) : undefined,
      ),
    )
    .as("per_invoice");
  const owed = sql`(${perInvoice.billed} - ${perInvoice.paid})`;
  const rows = await db
    .select({
      branchId: perInvoice.branchId,
      branchName: br.name,
      programId: perInvoice.programId,
      programName: pr.name,
      openInvoices: sql<string>`count(*) filter (where ${owed} > 0)::text`,
      billed: sql<string>`sum(${perInvoice.billed})::text`,
      paid: sql<string>`sum(${perInvoice.paid})::text`,
      outstanding: sql<string>`sum(${owed})::text`,
      overdue: sql<string>`coalesce(sum(${owed}) filter (where ${perInvoice.dueOn} < ${today}), 0)::text`,
    })
    .from(perInvoice)
    .innerJoin(
      br,
      and(eq(br.tenantId, context.tenantId), eq(br.id, perInvoice.branchId)),
    )
    .innerJoin(
      pr,
      and(eq(pr.tenantId, context.tenantId), eq(pr.id, perInvoice.programId)),
    )
    .groupBy(perInvoice.branchId, br.name, perInvoice.programId, pr.name)
    .orderBy(br.name, pr.name);
  const mapped = rows.map((r) => ({
    branchId: r.branchId,
    branchName: r.branchName,
    programId: r.programId,
    programName: r.programName,
    openInvoices: Number(r.openInvoices),
    billedPaise: toSafeNumber(r.billed),
    paidPaise: toSafeNumber(r.paid),
    outstandingPaise: toSafeNumber(r.outstanding),
    overduePaise: toSafeNumber(r.overdue),
  }));
  const total = mapped.reduce(
    (sum, r) => ({
      openInvoices: sum.openInvoices + r.openInvoices,
      billedPaise: addPaise(sum.billedPaise, r.billedPaise),
      paidPaise: addPaise(sum.paidPaise, r.paidPaise),
      outstandingPaise: addPaise(sum.outstandingPaise, r.outstandingPaise),
      overduePaise: addPaise(sum.overduePaise, r.overduePaise),
    }),
    {
      openInvoices: 0,
      billedPaise: 0,
      paidPaise: 0,
      outstandingPaise: 0,
      overduePaise: 0,
    },
  );
  return { asOf: today, timeZone, rows: mapped, total };
}

export type OverdueAccountRow = {
  feeAccountId: string;
  studentName: string;
  branchName: string;
  programName: string;
  overduePaise: number;
  oldestDueOn: string;
};

/**
 * Fee accounts with money overdue today (Phase 45 owner report), largest first. Same arithmetic as
 * `outstandingByBranchProgram`: live invoice items minus live allocations and live adjustments, for invoices past due.
 */
export async function overdueAccounts(
  db: Database,
  context: AccessContext,
  filter: ReportFilter = {},
  limit = 50,
): Promise<{ asOf: string; rows: OverdueAccountRow[] }> {
  assertCan(context, "fees.read");
  const { today } = await institute(db, context);
  const inv = schema.feeInvoices;
  const item = schema.feeInvoiceItems;
  const alloc = schema.paymentAllocations;
  const fa = schema.feeAccounts;
  const bp = schema.branchPrograms;
  const owed = sql<string>`((select coalesce(sum(${item.amountPaise}), 0) from ${item} where ${item.tenantId} = ${inv.tenantId} and ${item.invoiceId} = ${inv.id})
    - (select coalesce(sum(${alloc.amountPaise}), 0) from ${alloc} where ${alloc.tenantId} = ${inv.tenantId} and ${alloc.invoiceId} = ${inv.id} and ${liveAllocationSql()})
    - ${adjustedSql(inv.tenantId, inv.id)})`;
  const perInvoice = db
    .select({
      feeAccountId: inv.feeAccountId,
      dueOn: inv.dueOn,
      owed: sql<string>`${owed}`.as("owed"),
    })
    .from(inv)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, inv.tenantId), eq(fa.id, inv.feeAccountId)),
    )
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .where(
      and(
        eq(inv.tenantId, context.tenantId),
        sql`${inv.dueOn} < ${today}`,
        sql`not ${cancelledSql(inv.tenantId, inv.id)}`,
        visible(context, inv.branchId),
        filter.branchId ? eq(inv.branchId, filter.branchId) : undefined,
        filter.programId ? eq(bp.programId, filter.programId) : undefined,
      ),
    )
    .as("per_invoice");
  const rows = await db
    .select({
      feeAccountId: perInvoice.feeAccountId,
      studentName: schema.students.fullName,
      branchName: schema.branches.name,
      programName: schema.programs.name,
      overdue: sql<string>`sum(${perInvoice.owed})::text`,
      oldest: sql<string>`min(${perInvoice.dueOn})::text`,
    })
    .from(perInvoice)
    .innerJoin(
      fa,
      and(
        eq(fa.tenantId, context.tenantId),
        eq(fa.id, perInvoice.feeAccountId),
      ),
    )
    .innerJoin(
      schema.studentEnrollments,
      and(
        eq(schema.studentEnrollments.tenantId, fa.tenantId),
        eq(schema.studentEnrollments.id, fa.enrollmentId),
      ),
    )
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, fa.tenantId),
        eq(schema.students.id, schema.studentEnrollments.studentId),
      ),
    )
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, bp.tenantId),
        eq(schema.branches.id, bp.branchId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, bp.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    )
    .where(sql`${perInvoice.owed} > 0`)
    .groupBy(
      perInvoice.feeAccountId,
      schema.students.fullName,
      schema.branches.name,
      schema.programs.name,
    )
    .orderBy(sql`sum(${perInvoice.owed}) desc`)
    .limit(limit);
  return {
    asOf: today,
    rows: rows.map((r) => ({
      feeAccountId: r.feeAccountId,
      studentName: r.studentName,
      branchName: r.branchName,
      programName: r.programName,
      overduePaise: toSafeNumber(r.overdue),
      oldestDueOn: r.oldest,
    })),
  };
}
