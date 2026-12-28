import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import {
  writeAuditLogs,
  type AuditEntry,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";
import { billingPlacement } from "./billing-placement";
import {
  concessionLines,
  concessionRulesFor,
  type ConcessionLine,
} from "./concessions";
import { cancelledSql } from "./ledger";
import { addPaise } from "./money";

/**
 * What a month's bill is, for one fee account or for many (Phase 16A rules, ADR-0018; many at once since Phase 110,
 * ADR-0106). The bill made on one fee account, the preview of a whole month, and the automatic run all use `planBills`
 * and `writeBills`, so they cannot disagree about who pays what.
 *
 * Which structures apply to an account in a month, per fee head:
 *   - active (not archived), same branch-program pair as the enrollment;
 *   - a year, if set, must cover the month; a class, if set, must be the class the enrollment was placed in for the
 *     month (`billingPlacement`: the placement in the month's own academic year first); a course, if set, must be a
 *     course of a batch the enrollment was in during the month;
 *   - one_time: only if this account was never charged from that structure; recurring every N months: only in months
 *     N, 2N, ... after the anchor (the year's first month if the structure has a year, otherwise the month the
 *     enrollment began);
 *   - the most specific wins (class or course beats none, then year beats none). Two equally specific ones are a
 *     conflict: the app never guesses an amount.
 */
const INVOICE_PREFIX = "INV-";
const INVOICE_DIGITS = 6;
/** Accounts read or rows written in one statement. */
const CHUNK = 500;

/** "2026-05" → 2026*12 + 4. */
export function monthIndex(period: string): number {
  const [y, m] = period.split("-").map(Number);
  return y! * 12 + (m! - 1);
}
export function periodOf(index: number): string {
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function formatInvoiceNumber(sequence: number): string {
  return `${INVOICE_PREFIX}${String(sequence).padStart(INVOICE_DIGITS, "0")}`;
}

export async function tenantTimezone(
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
  branchProgramId: string;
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

export type Charge = {
  structureId: string;
  feeHeadId: string;
  description: string;
  amountPaise: number;
  dueOn: string;
};
export type BillPlan =
  | { kind: "existing"; invoiceId: string; invoiceNumber: string }
  | { kind: "inactive" }
  | { kind: "before_enrollment" }
  /** Two equally specific fees for one head. */
  | { kind: "conflict"; feeHeadName: string }
  /** No fee structure fits this student at all. */
  | { kind: "no_fee" }
  /** Fees fit, but none falls in this month. */
  | { kind: "nothing_due" }
  | {
      kind: "due";
      /** 0 for a month's first bill; more when earlier ones were cancelled. */
      revision: number;
      dueOn: string;
      totalPaise: number;
      charges: Charge[];
      concessions: ConcessionLine[];
    };
export type PlannedAccount = {
  accountId: string;
  branchId: string;
  /** The class and courses that decide the fee, for a list. */
  groups: string[];
  plan: BillPlan;
};

function decide(
  account: { status: string; startPeriod: string; branchProgramId: string },
  period: string,
  candidates: Candidate[],
  classId: string | undefined,
  courseIds: ReadonlySet<string>,
  charged: ReadonlySet<string>,
): Exclude<BillPlan, { kind: "due" | "existing" }> | { due: Candidate[] } {
  if (account.status !== "active") return { kind: "inactive" };
  if (monthIndex(period) < monthIndex(account.startPeriod))
    return { kind: "before_enrollment" };
  const fitting = candidates.filter((c) => {
    if (c.branchProgramId !== account.branchProgramId) return false;
    if (c.academicYearId) {
      if (!c.yearStartsOn || !c.yearEndsOn) return false;
      const inYear =
        monthIndex(c.yearStartsOn.slice(0, 7)) <= monthIndex(period) &&
        `${period}-01` <= c.yearEndsOn;
      if (!inYear) return false;
    }
    if (c.classId && c.classId !== classId) return false;
    return !c.courseId || courseIds.has(c.courseId);
  });
  if (fitting.length === 0) return { kind: "no_fee" };
  const due = fitting.filter((c) => {
    if (c.scheduleKind === "one_time") return !charged.has(c.id);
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
      return { kind: "conflict", feeHeadName: top[0]!.feeHeadName };
    chosen.push(top[0]!);
  }
  return chosen.length === 0 ? { kind: "nothing_due" } : { due: chosen };
}

/** Rows by a key, in their order. */
function byKey<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(row);
    else map.set(key(row), [row]);
  }
  return map;
}

/**
 * The month's bill for each account, in the order of `accountIds`. Reads only. To write what it says, lock the accounts
 * first in the same transaction and pass `lock`, which also holds the concessions still.
 */
export async function planBills(
  db: DbExecutor,
  tenantId: string,
  period: string,
  accountIds: string[],
  options: { timezone: string; lock?: boolean },
): Promise<PlannedAccount[]> {
  const planned: PlannedAccount[] = [];
  if (accountIds.length === 0) return planned;
  const { timezone } = options;
  const s = schema.feeStructures;
  const h = schema.feeHeads;
  const y = schema.academicYears;
  const candidates: Candidate[] = await db
    .select({
      id: s.id,
      branchProgramId: s.branchProgramId,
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
      and(eq(s.tenantId, tenantId), isNull(s.archivedAt), isNull(h.archivedAt)),
    )
    .orderBy(asc(h.name), asc(s.id));
  for (let i = 0; i < accountIds.length; i += CHUNK)
    planned.push(
      ...(await planChunk(
        db,
        tenantId,
        period,
        accountIds.slice(i, i + CHUNK),
        candidates,
        timezone,
        options.lock ?? false,
      )),
    );
  return planned;
}

async function planChunk(
  db: DbExecutor,
  tenantId: string,
  period: string,
  accountIds: string[],
  candidates: Candidate[],
  timezone: string,
  lock: boolean,
): Promise<PlannedAccount[]> {
  const fa = schema.feeAccounts;
  const e = schema.studentEnrollments;
  const inv = schema.feeInvoices;
  const item = schema.feeInvoiceItems;
  const p = schema.enrollmentPlacements;
  const c = schema.schoolClasses;
  const ay = schema.academicYears;
  const b = schema.enrollmentBatchAssignments;
  const co = schema.coachingCourses;
  const periodMonth = `${period}-01`;
  const nextMonth = `${periodOf(monthIndex(period) + 1)}-01`;
  const from = sql`(${periodMonth}::timestamp at time zone ${timezone})`;
  const to = sql`(${nextMonth}::timestamp at time zone ${timezone})`;

  const accounts = await db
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
    .where(and(eq(fa.tenantId, tenantId), inArray(fa.id, accountIds)));
  const enrollmentIds = accounts.map((a) => a.enrollmentId);

  // The month's invoices so far: at most one live one per account, plus any cancelled revisions (16B).
  const invoices = byKey(
    await db
      .select({
        id: inv.id,
        feeAccountId: inv.feeAccountId,
        invoiceNumber: inv.invoiceNumber,
        revision: inv.revision,
        cancelled: sql<boolean>`${cancelledSql(inv.tenantId, inv.id)}`,
      })
      .from(inv)
      .where(
        and(
          eq(inv.tenantId, tenantId),
          inArray(inv.feeAccountId, accountIds),
          eq(inv.periodMonth, periodMonth),
        ),
      ),
    (row) => row.feeAccountId,
  );
  // What each enrollment was in during the month: its class (see billingPlacement), and every course it had a batch in.
  const placements = byKey(
    await db
      .select({
        enrollmentId: p.enrollmentId,
        classId: p.classId,
        className: c.name,
        inForce: sql<boolean>`(${p.endedAt} is null or ${p.endedAt} > ${from})`,
        yearStartsOn: ay.startsOn,
        yearEndsOn: ay.endsOn,
      })
      .from(p)
      .innerJoin(
        ay,
        and(eq(ay.tenantId, p.tenantId), eq(ay.id, p.academicYearId)),
      )
      .innerJoin(c, and(eq(c.tenantId, p.tenantId), eq(c.id, p.classId)))
      .where(
        and(
          eq(p.tenantId, tenantId),
          inArray(p.enrollmentId, enrollmentIds),
          sql`${p.placedAt} < ${to}`,
        ),
      )
      .orderBy(asc(p.placedAt)),
    (row) => row.enrollmentId,
  );
  const courses = byKey(
    await db
      .selectDistinct({
        enrollmentId: b.enrollmentId,
        courseId: b.courseId,
        courseName: co.name,
      })
      .from(b)
      .innerJoin(co, and(eq(co.tenantId, b.tenantId), eq(co.id, b.courseId)))
      .where(
        and(
          eq(b.tenantId, tenantId),
          inArray(b.enrollmentId, enrollmentIds),
          sql`${b.startedAt} < ${to}`,
          sql`(${b.endedAt} is null or ${b.endedAt} > ${from})`,
        ),
      )
      .orderBy(asc(co.name)),
    (row) => row.enrollmentId,
  );
  const charged = byKey(
    await db
      .selectDistinct({
        feeAccountId: item.feeAccountId,
        structureId: item.feeStructureId,
      })
      .from(item)
      .where(
        and(
          eq(item.tenantId, tenantId),
          inArray(item.feeAccountId, accountIds),
          // A one-time fee on a cancelled invoice was never really charged.
          sql`not ${cancelledSql(item.tenantId, item.invoiceId)}`,
        ),
      ),
    (row) => row.feeAccountId,
  );
  // Approved concessions covering this month (Phase 43): negative lines, never below zero per head.
  const rules = byKey(
    await concessionRulesFor(db, tenantId, accountIds, periodMonth, lock),
    (row) => row.feeAccountId,
  );

  const byId = new Map(accounts.map((a) => [a.id, a]));
  return accountIds.flatMap((id): PlannedAccount[] => {
    const account = byId.get(id);
    if (!account) return [];
    const placement = billingPlacement(
      placements.get(account.enrollmentId) ?? [],
      period,
    );
    const mine = courses.get(account.enrollmentId) ?? [];
    const base = {
      accountId: id,
      branchId: account.branchId,
      groups: [
        ...(placement ? [placement.className] : []),
        ...mine.map((x) => x.courseName),
      ],
    };
    const months = invoices.get(id) ?? [];
    const live = months.find((row) => !row.cancelled);
    if (live)
      return [
        {
          ...base,
          plan: {
            kind: "existing",
            invoiceId: live.id,
            invoiceNumber: live.invoiceNumber,
          },
        },
      ];
    const decided = decide(
      account,
      period,
      candidates,
      placement?.classId,
      new Set(mine.map((x) => x.courseId)),
      new Set((charged.get(id) ?? []).map((x) => x.structureId)),
    );
    if (!("due" in decided)) return [{ ...base, plan: decided }];
    const charges = decided.due.map((x) => ({
      structureId: x.id,
      feeHeadId: x.feeHeadId,
      description: x.name,
      amountPaise: x.amountPaise,
      dueOn: `${period}-${String(x.dueDay ?? 1).padStart(2, "0")}`,
    }));
    const concessions = concessionLines(charges, rules.get(id) ?? []);
    return [
      {
        ...base,
        plan: {
          kind: "due",
          revision: months.length
            ? Math.max(...months.map((x) => x.revision)) + 1
            : 0,
          dueOn: charges.map((x) => x.dueOn).sort()[0]!,
          totalPaise: addPaise(
            charges.reduce((sum, x) => addPaise(sum, x.amountPaise), 0),
            ...concessions.map((x) => x.amountPaise),
          ),
          charges,
          concessions,
        },
      },
    ];
  });
}

/** Takes the next `count` invoice numbers inside the invoices' transaction (see `fee_invoice_counters`). */
async function issueInvoiceNumbers(
  tx: DbTransaction,
  tenantId: string,
  count: number,
): Promise<string[]> {
  const counters = schema.feeInvoiceCounters;
  const [row] = await tx
    .insert(counters)
    .values({ tenantId, lastNumber: count })
    .onConflictDoUpdate({
      target: counters.tenantId,
      set: { lastNumber: sql`${counters.lastNumber} + ${count}::int` },
    })
    .returning({ last: counters.lastNumber });
  return Array.from({ length: count }, (_, i) =>
    formatInvoiceNumber(row!.last - count + 1 + i),
  );
}

export type BillWriter = {
  tenantId: string;
  /** Who the invoices are recorded under: for the automatic run, the owner who switched it on. */
  issuedByUserId: string;
  audit: Pick<AuditEntry, "actorUserId" | "source" | "requestId">;
  /** The run these bills belong to, when many are made at once. */
  runId?: string;
};

/** The institute and the signed-in person, for bills they make. */
export function writerBase(
  context: AccessContext,
): Pick<BillWriter, "tenantId" | "audit"> {
  return {
    tenantId: context.tenantId,
    audit: {
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId ?? null,
    },
  };
}

/** Writes the planned bills that are due, with one activity-log entry each. The accounts must be locked already. */
export async function writeBills(
  tx: DbTransaction,
  writer: BillWriter,
  period: string,
  planned: PlannedAccount[],
): Promise<{ accountId: string; invoiceId: string; invoiceNumber: string }[]> {
  const { tenantId } = writer;
  const due = planned.flatMap((x) =>
    x.plan.kind === "due" ? [{ ...x, plan: x.plan }] : [],
  );
  if (due.length === 0) return [];
  const periodMonth = `${period}-01`;
  const numbers = await issueInvoiceNumbers(tx, tenantId, due.length);
  const made: {
    accountId: string;
    invoiceId: string;
    invoiceNumber: string;
  }[] = [];
  for (let i = 0; i < due.length; i += CHUNK) {
    const part = due.slice(i, i + CHUNK);
    const created = await tx
      .insert(schema.feeInvoices)
      .values(
        part.map((x, n) => ({
          tenantId,
          feeAccountId: x.accountId,
          branchId: x.branchId,
          invoiceNumber: numbers[i + n]!,
          periodMonth,
          revision: x.plan.revision,
          dueOn: x.plan.dueOn,
          issuedByUserId: writer.issuedByUserId,
        })),
      )
      .returning({
        id: schema.feeInvoices.id,
        accountId: schema.feeInvoices.feeAccountId,
        invoiceNumber: schema.feeInvoices.invoiceNumber,
      });
    const invoiceOf = new Map(created.map((x) => [x.accountId, x]));
    const line = (x: (typeof part)[number], charge: Charge) => ({
      tenantId,
      invoiceId: invoiceOf.get(x.accountId)!.id,
      feeAccountId: x.accountId,
      periodMonth,
      feeHeadId: charge.feeHeadId,
      feeStructureId: charge.structureId,
      dueOn: charge.dueOn,
    });
    const charges = part.flatMap((x) =>
      x.plan.charges.map((charge) => ({
        ...line(x, charge),
        description: charge.description,
        amountPaise: charge.amountPaise,
      })),
    );
    const concessions = part.flatMap((x) =>
      x.plan.concessions.map((off) => ({
        ...line(
          x,
          x.plan.charges.find((charge) => charge.feeHeadId === off.feeHeadId)!,
        ),
        description: off.description,
        amountPaise: off.amountPaise,
        kind: "concession" as const,
        concessionId: off.concessionId,
      })),
    );
    // Charges first: a trigger checks each concession line against its charge.
    for (let k = 0; k < charges.length; k += CHUNK)
      await tx
        .insert(schema.feeInvoiceItems)
        .values(charges.slice(k, k + CHUNK));
    for (let k = 0; k < concessions.length; k += CHUNK)
      await tx
        .insert(schema.feeInvoiceItems)
        .values(concessions.slice(k, k + CHUNK));
    await writeAuditLogs(
      tx,
      part.map((x) => {
        const invoice = invoiceOf.get(x.accountId)!;
        return {
          ...writer.audit,
          tenantId,
          action: "fee_invoice.generated",
          resourceType: "fee_invoice",
          resourceId: invoice.id,
          newValues: {
            invoiceNumber: invoice.invoiceNumber,
            feeAccountId: x.accountId,
            period,
            revision: x.plan.revision,
            items: x.plan.charges.length,
            concessions: x.plan.concessions.length,
            totalPaise: x.plan.totalPaise,
            ...(writer.runId ? { runId: writer.runId } : {}),
          },
        };
      }),
    );
    for (const x of part) {
      const invoice = invoiceOf.get(x.accountId)!;
      made.push({
        accountId: x.accountId,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
      });
    }
  }
  return made;
}
