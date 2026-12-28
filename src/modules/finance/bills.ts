import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { compareClassNames } from "@/lib/text";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  assertCanAcrossAllBranches,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  monthIndex,
  periodOf,
  planBills,
  tenantTimezone,
  writeBills,
  writerBase,
  type BillWriter,
  type PlannedAccount,
} from "./billing";
import { openMissingFeeAccounts } from "./accounts";
import { FeePeriodInvalidError } from "./errors";
import { MAX_MONTHS_AHEAD, todayInInstitute } from "./invoices";
import { addPaise } from "./money";

/**
 * Billing a whole month at once (Phase 110, ADR-0106): the preview, the button, and the automatic run.
 *
 * Every bill is planned and written by `./billing`, the same as a bill made on one fee account. A whole month is written
 * in ONE transaction: all of it or nothing. Repeating it makes no second bill, because an account that has a live
 * invoice for the month is left out, and so is one whose invoice for the month was cancelled: someone decided that, so a
 * new one is made by hand on the fee account.
 */
const fa = schema.feeAccounts;
const settings = schema.feeBillingSettings;
const runs = schema.feeBillingRuns;
const STUDENTS_SHOWN = 200;
const RUNS_SHOWN = 12;

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export type BillGroup = {
  label: string;
  branchName: string;
  count: number;
  totalPaise: number;
};
export type LeftOutStudent = {
  accountId: string;
  studentName: string;
  admissionNumber: string | null;
  group: string;
  branchName: string;
  /** For two fees that clash: the fee head. */
  feeHeadName: string | null;
};
export type StudentWithoutAccount = {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
  branchName: string;
};
export type MonthPreview = {
  period: string;
  /** Bills that would be made. */
  count: number;
  totalPaise: number;
  groups: BillGroup[];
  /** Of those, how many are due before today. */
  dueBeforeToday: number;
  /** Students who already have this month's bill. */
  already: number;
  /** Students whose bill for this month was cancelled: not made again here. */
  cancelled: number;
  nothingDue: number;
  /** Active students with no fee account: nothing can bill them until it is opened. */
  noAccount: { count: number; students: StudentWithoutAccount[] };
  noFee: { count: number; groups: BillGroup[]; students: LeftOutStudent[] };
  conflicts: { count: number; students: LeftOutStudent[] };
};

const isNew = (x: PlannedAccount) =>
  x.plan.kind === "due" && x.plan.revision === 0;
const totalOf = (planned: PlannedAccount[]) =>
  planned.reduce(
    (sum, x) =>
      x.plan.kind === "due" ? addPaise(sum, x.plan.totalPaise) : sum,
    0,
  );

/**
 * The ACTIVE ENROLLMENTS this person may bill, never only the fee accounts: a student without an account must be seen,
 * not skipped. The accounts are always in the same order, so that two runs lock them alike.
 */
async function billable(
  db: DbExecutor,
  tenantId: string,
  context: AccessContext | null,
): Promise<{ accountIds: string[]; withoutAccount: string[] }> {
  const e = schema.studentEnrollments;
  const rows = await db
    .select({ enrollmentId: e.id, accountId: fa.id })
    .from(e)
    .leftJoin(fa, and(eq(fa.tenantId, e.tenantId), eq(fa.enrollmentId, e.id)))
    .where(
      and(
        eq(e.tenantId, tenantId),
        eq(e.status, "active"),
        context ? branchVisibility(context, e.branchId) : undefined,
      ),
    )
    .orderBy(asc(fa.id), asc(e.id));
  return {
    accountIds: rows.flatMap((row) => (row.accountId ? [row.accountId] : [])),
    withoutAccount: rows.flatMap((row) =>
      row.accountId ? [] : [row.enrollmentId],
    ),
  };
}

async function studentsWithoutAccount(
  db: DbExecutor,
  tenantId: string,
  enrollmentIds: string[],
  branchNames: Map<string, string>,
): Promise<StudentWithoutAccount[]> {
  if (enrollmentIds.length === 0) return [];
  const e = schema.studentEnrollments;
  const s = schema.students;
  const rows = await db
    .select({
      enrollmentId: e.id,
      studentId: s.id,
      studentName: s.fullName,
      admissionNumber: s.admissionNumber,
      branchId: e.branchId,
    })
    .from(e)
    .innerJoin(s, and(eq(s.tenantId, e.tenantId), eq(s.id, e.studentId)))
    .where(and(eq(e.tenantId, tenantId), inArray(e.id, enrollmentIds)))
    .orderBy(asc(s.fullName), asc(e.id));
  return rows.map(({ branchId, ...row }) => ({
    ...row,
    branchName: branchNames.get(branchId) ?? "",
  }));
}

async function checkedPeriod(
  db: DbExecutor,
  tenantId: string,
  period: string,
): Promise<{ period: string; today: string }> {
  if (!periodSchema.safeParse(period).success)
    throw new FeePeriodInvalidError("format");
  const today = await todayInInstitute(db, tenantId);
  if (monthIndex(period) > monthIndex(today.slice(0, 7)) + MAX_MONTHS_AHEAD)
    throw new FeePeriodInvalidError("too_far_ahead");
  return { period, today };
}

function groupUp(
  planned: PlannedAccount[],
  branchNames: Map<string, string>,
): BillGroup[] {
  const found = new Map<string, BillGroup>();
  for (const x of planned) {
    const label = x.groups.join(", ");
    const key = `${x.branchId} ${label}`;
    const paise = x.plan.kind === "due" ? x.plan.totalPaise : 0;
    const group = found.get(key);
    if (group) {
      group.count += 1;
      group.totalPaise = addPaise(group.totalPaise, paise);
    } else
      found.set(key, {
        label,
        branchName: branchNames.get(x.branchId) ?? "",
        count: 1,
        totalPaise: paise,
      });
  }
  return [...found.values()].sort(
    (a, b) =>
      a.branchName.localeCompare(b.branchName) ||
      compareClassNames(a.label, b.label),
  );
}

async function namesOf(
  db: DbExecutor,
  tenantId: string,
  planned: PlannedAccount[],
  branchNames: Map<string, string>,
): Promise<LeftOutStudent[]> {
  const shown = planned.slice(0, STUDENTS_SHOWN);
  if (shown.length === 0) return [];
  const e = schema.studentEnrollments;
  const s = schema.students;
  const rows = await db
    .select({
      accountId: fa.id,
      studentName: s.fullName,
      admissionNumber: s.admissionNumber,
    })
    .from(fa)
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .innerJoin(s, and(eq(s.tenantId, e.tenantId), eq(s.id, e.studentId)))
    .where(
      and(
        eq(fa.tenantId, tenantId),
        inArray(
          fa.id,
          shown.map((x) => x.accountId),
        ),
      ),
    );
  const byId = new Map(shown.map((x) => [x.accountId, x]));
  return rows
    .map((row) => {
      const x = byId.get(row.accountId)!;
      return {
        ...row,
        group: x.groups.join(", "),
        branchName: branchNames.get(x.branchId) ?? "",
        feeHeadName: x.plan.kind === "conflict" ? x.plan.feeHeadName : null,
      };
    })
    .sort(
      (a, b) =>
        a.branchName.localeCompare(b.branchName) ||
        compareClassNames(a.group, b.group) ||
        a.studentName.localeCompare(b.studentName),
    );
}

/** What pressing "Generate bills" for a month would do, in this person's branches. Changes nothing (`fees.read`). */
export async function previewMonth(
  db: Database,
  context: AccessContext,
  month: string,
): Promise<MonthPreview> {
  assertCan(context, "fees.read");
  const { tenantId } = context;
  const { period, today } = await checkedPeriod(db, tenantId, month);
  const { accountIds, withoutAccount } = await billable(db, tenantId, context);
  const [planned, branches] = await Promise.all([
    planBills(db, tenantId, period, accountIds, {
      timezone: await tenantTimezone(db, tenantId),
    }),
    db
      .select({ id: schema.branches.id, name: schema.branches.name })
      .from(schema.branches)
      .where(eq(schema.branches.tenantId, tenantId)),
  ]);
  const branchNames = new Map(branches.map((b) => [b.id, b.name]));
  const of = (kind: PlannedAccount["plan"]["kind"]) =>
    planned.filter((x) => x.plan.kind === kind);
  // Students of one class stand together, so that a whole class without a fee is easy to see.
  const byClass = (list: PlannedAccount[]) =>
    [...list].sort((a, b) =>
      compareClassNames(a.groups.join(", "), b.groups.join(", ")),
    );
  const due = planned.filter(isNew);
  const [noFee, conflicts] = [byClass(of("no_fee")), byClass(of("conflict"))];
  return {
    period,
    count: due.length,
    totalPaise: totalOf(due),
    groups: groupUp(due, branchNames),
    dueBeforeToday: due.filter(
      (x) => x.plan.kind === "due" && x.plan.dueOn < today,
    ).length,
    already: of("existing").length,
    cancelled: of("due").length - due.length,
    nothingDue: of("nothing_due").length,
    noAccount: {
      count: withoutAccount.length,
      students: await studentsWithoutAccount(
        db,
        tenantId,
        withoutAccount.slice(0, STUDENTS_SHOWN),
        branchNames,
      ),
    },
    noFee: {
      count: noFee.length,
      groups: groupUp(noFee, branchNames),
      students: await namesOf(db, tenantId, noFee, branchNames),
    },
    conflicts: {
      count: conflicts.length,
      students: await namesOf(db, tenantId, conflicts, branchNames),
    },
  };
}

/** One bulk billing at a time per institute: the button and the automatic run wait for each other. */
const lockBilling = (tx: DbTransaction, tenantId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('fee_billing:' || ${tenantId}::text, 0))`,
  );

/** Locks the accounts and plans the month again, so what is written is what is true at this moment. */
async function lockAndPlan(
  tx: DbTransaction,
  tenantId: string,
  period: string,
  context: AccessContext | null,
): Promise<{ planned: PlannedAccount[]; noAccount: number }> {
  const { accountIds: ids, withoutAccount } = await billable(
    tx,
    tenantId,
    context,
  );
  for (let i = 0; i < ids.length; i += 1000)
    await tx
      .select({ id: fa.id })
      .from(fa)
      .where(
        and(eq(fa.tenantId, tenantId), inArray(fa.id, ids.slice(i, i + 1000))),
      )
      .orderBy(asc(fa.id))
      .for("update");
  const planned = await planBills(tx, tenantId, period, ids, {
    timezone: await tenantTimezone(tx, tenantId),
    lock: true,
  });
  return { planned, noAccount: withoutAccount.length };
}

async function writeRun(
  tx: DbTransaction,
  writer: BillWriter,
  kind: "automatic" | "manual",
  period: string,
  planned: PlannedAccount[],
  accounts: { accountsOpened: number; noAccount: number },
): Promise<{ count: number; totalPaise: number }> {
  const runId = randomUUID();
  const due = planned.filter(isNew);
  await writeBills(tx, { ...writer, runId }, period, due);
  const counts = {
    invoices: due.length,
    totalPaise: totalOf(due),
    noFee: planned.filter((x) => x.plan.kind === "no_fee").length,
    conflicts: planned.filter((x) => x.plan.kind === "conflict").length,
    ...accounts,
  };
  await tx.insert(runs).values({
    id: runId,
    tenantId: writer.tenantId,
    kind,
    periodMonth: `${period}-01`,
    startedByUserId: writer.issuedByUserId,
    ...counts,
  });
  await writeAuditLog(tx, {
    ...writer.audit,
    tenantId: writer.tenantId,
    action: "fee_billing.month_billed",
    resourceType: "fee_billing_run",
    resourceId: runId,
    newValues: { kind, period, ...counts },
  });
  return { count: counts.invoices, totalPaise: counts.totalPaise };
}

export type GenerateBillsResult =
  | { status: "done"; count: number; totalPaise: number }
  /** Something changed since the preview: nothing was made. */
  | { status: "changed" };

/**
 * Makes the month's bills (`fees.manage`, in the person's branches). `seen` is what the preview showed: if the number of
 * bills or the total is not the same any more, nothing is made and the person looks again.
 */
export async function generateBills(
  db: Database,
  context: AccessContext,
  input: { period: string; seen: { count: number; totalPaise: number } },
): Promise<GenerateBillsResult> {
  assertCan(context, "fees.manage");
  const { tenantId } = context;
  const { period } = await checkedPeriod(db, tenantId, input.period);
  return db.transaction(async (tx) => {
    await lockBilling(tx, tenantId);
    const { planned, noAccount } = await lockAndPlan(
      tx,
      tenantId,
      period,
      context,
    );
    const due = planned.filter(isNew);
    if (
      due.length === 0 ||
      due.length !== input.seen.count ||
      totalOf(due) !== input.seen.totalPaise
    )
      return { status: "changed" as const };
    const made = await writeRun(
      tx,
      { issuedByUserId: context.userId, ...writerBase(context) },
      "manual",
      period,
      planned,
      { accountsOpened: 0, noAccount },
    );
    return { status: "done" as const, ...made };
  });
}

export type RepairResult =
  | { status: "done"; count: number }
  /** Not the number the person saw any more: nothing was opened. */
  | { status: "changed" };

/**
 * Opens the missing fee accounts of active students (`fees.manage`, in the person's branches), so that they can be
 * billed. `seen` is the number the person confirmed. Makes no bill.
 */
export async function repairFeeAccounts(
  db: Database,
  context: AccessContext,
  seen: number,
): Promise<RepairResult> {
  assertCan(context, "fees.manage");
  const { tenantId } = context;
  return db.transaction(async (tx) => {
    await lockBilling(tx, tenantId);
    const { withoutAccount } = await billable(tx, tenantId, context);
    if (withoutAccount.length === 0 || withoutAccount.length !== seen)
      return { status: "changed" as const };
    const count = await openMissingFeeAccounts(
      tx,
      tenantId,
      writerBase(context).audit,
      branchVisibility(context, schema.studentEnrollments.branchId),
    );
    return { status: "done" as const, count };
  });
}

// --------------------------------------------------------------- automatic

/** The first month a new choice may bill: this month if its billing day is still to come (or today), else the next. */
export function firstMonthFor(today: string, billingDay: number): string {
  const month = today.slice(0, 7);
  return Number(today.slice(8, 10)) <= billingDay
    ? month
    : periodOf(monthIndex(month) + 1);
}

const dayOf = (period: string, day: number) =>
  `${period}-${String(day).padStart(2, "0")}`;

export type BillingAutomation = {
  automatic: boolean;
  billingDay: number;
  /** When the next automatic bills are made, `YYYY-MM-DD`. Null while it is off. */
  nextOn: string | null;
};

export async function getBillingAutomation(
  db: Database,
  context: AccessContext,
): Promise<BillingAutomation> {
  assertCan(context, "fees.read");
  const { tenantId } = context;
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.tenantId, tenantId));
  if (!row?.automatic)
    return {
      automatic: false,
      billingDay: row?.billingDay ?? 1,
      nextOn: null,
    };
  const today = await todayInInstitute(db, tenantId);
  const [last] = await db
    .select({ month: runs.periodMonth })
    .from(runs)
    .where(and(eq(runs.tenantId, tenantId), eq(runs.kind, "automatic")))
    .orderBy(desc(runs.periodMonth))
    .limit(1);
  const next = Math.max(
    monthIndex(row.firstMonth.slice(0, 7)),
    monthIndex(today.slice(0, 7)),
    last ? monthIndex(last.month.slice(0, 7)) + 1 : 0,
  );
  const on = dayOf(periodOf(next), row.billingDay);
  return {
    automatic: true,
    billingDay: row.billingDay,
    nextOn: on < today ? today : on,
  };
}

const automationSchema = z.object({
  automatic: z.boolean(),
  billingDay: z.coerce
    .number({ error: "Choose a day from 1 to 28." })
    .int("Choose a day from 1 to 28.")
    .min(1, "Choose a day from 1 to 28.")
    .max(28, "Choose a day from 1 to 28."),
});

/** The owner's switch (`fees.configure`, all branches). Audited. Never bills by itself and never for a day gone by. */
export async function saveBillingAutomation(
  db: Database,
  context: AccessContext,
  input: { automatic: boolean; billingDay: number | string },
): Promise<void> {
  assertCanAcrossAllBranches(context, "fees.configure");
  const data = automationSchema.parse(input);
  const { tenantId } = context;
  await db.transaction(async (tx) => {
    await lockBilling(tx, tenantId);
    const [before] = await tx
      .select()
      .from(settings)
      .where(eq(settings.tenantId, tenantId));
    const same =
      before?.automatic === data.automatic &&
      before.billingDay === data.billingDay;
    if (same) return;
    const values = {
      ...data,
      firstMonth: `${firstMonthFor(await todayInInstitute(tx, tenantId), data.billingDay)}-01`,
      updatedByUserId: context.userId,
    };
    await tx
      .insert(settings)
      .values({ tenantId, ...values })
      .onConflictDoUpdate({
        target: settings.tenantId,
        set: { ...values, updatedAt: new Date() },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_billing.automation_saved",
      resourceType: "tenant",
      resourceId: tenantId,
      previousValues: {
        automatic: before?.automatic ?? false,
        billingDay: before?.billingDay ?? null,
      },
      newValues: data,
    });
  });
}

/**
 * The scheduled run: for every institute that switched it on, this month's bills once the billing day has come. If the
 * server was off that day, they are made the next time it runs in the same month. A month is billed automatically once:
 * students who join later are billed with the button. Missing fee accounts are opened first, in the same transaction. One institute's failure does not stop the others.
 */
export async function runAutomaticBilling(
  db: Database,
  /** For tests: the day in the institute. */
  day?: string,
): Promise<{
  institutes: number;
  bills: number;
  accountsOpened: number;
  failed: number;
}> {
  const t = schema.tenants;
  const on = await db
    .select({ tenantId: settings.tenantId })
    .from(settings)
    .innerJoin(t, eq(t.id, settings.tenantId))
    .where(and(eq(settings.automatic, true), eq(t.status, "active")));
  const result = { institutes: 0, bills: 0, accountsOpened: 0, failed: 0 };
  for (const { tenantId } of on)
    try {
      const made = await billThisMonth(db, tenantId, day);
      if (made === null) continue;
      result.institutes += 1;
      result.bills += made.bills;
      result.accountsOpened += made.accountsOpened;
    } catch (error) {
      // The kind only: a database error can carry amounts.
      console.error("[fee-billing] run failed", safeErrorSummary(error));
      result.failed += 1;
    }
  return result;
}

async function billThisMonth(
  db: Database,
  tenantId: string,
  day: string | undefined,
): Promise<{ bills: number; accountsOpened: number } | null> {
  const today = day ?? (await todayInInstitute(db, tenantId));
  const period = today.slice(0, 7);
  const ready = async (tx: DbExecutor) => {
    const [row] = await tx
      .select()
      .from(settings)
      .where(eq(settings.tenantId, tenantId));
    if (
      !row?.automatic ||
      row.firstMonth > `${period}-01` ||
      dayOf(period, row.billingDay) > today
    )
      return null;
    const [done] = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.tenantId, tenantId),
          eq(runs.kind, "automatic"),
          eq(runs.periodMonth, `${period}-01`),
        ),
      );
    return done ? null : row;
  };
  // Nearly every call stops here, without waiting for a lock.
  if (!(await ready(db))) return null;
  return db.transaction(async (tx) => {
    await lockBilling(tx, tenantId);
    const row = await ready(tx);
    if (!row) return null;
    const audit = {
      actorUserId: null,
      source: "script",
      requestId: null,
    } as const;
    const accountsOpened = await openMissingFeeAccounts(tx, tenantId, audit);
    const { planned, noAccount } = await lockAndPlan(
      tx,
      tenantId,
      period,
      null,
    );
    const made = await writeRun(
      tx,
      {
        tenantId,
        issuedByUserId: row.updatedByUserId,
        audit,
      },
      "automatic",
      period,
      planned,
      { accountsOpened, noAccount },
    );
    return { bills: made.count, accountsOpened };
  });
}

export type BillingRunView = {
  id: string;
  kind: "automatic" | "manual";
  period: string;
  startedByName: string;
  invoices: number;
  totalPaise: number;
  noFee: number;
  conflicts: number;
  /** Missing fee accounts this run opened before billing. */
  accountsOpened: number;
  /** Students left out because they have no fee account. */
  noAccount: number;
  createdAt: Date;
};

/** The latest runs. Their totals are of whole runs, so only someone with every branch sees them. */
export async function listBillingRuns(
  db: Database,
  context: AccessContext,
): Promise<BillingRunView[]> {
  assertCan(context, "fees.read");
  if (!hasAllBranches(context)) return [];
  const u = schema.users;
  const rows = await db
    .select({
      id: runs.id,
      kind: runs.kind,
      periodMonth: runs.periodMonth,
      startedByName: u.name,
      invoices: runs.invoices,
      totalPaise: runs.totalPaise,
      noFee: runs.noFee,
      conflicts: runs.conflicts,
      accountsOpened: runs.accountsOpened,
      noAccount: runs.noAccount,
      createdAt: runs.createdAt,
    })
    .from(runs)
    .innerJoin(u, eq(u.id, runs.startedByUserId))
    .where(eq(runs.tenantId, context.tenantId))
    .orderBy(desc(runs.createdAt))
    .limit(RUNS_SHOWN);
  return rows.map(({ periodMonth, ...row }) => ({
    ...row,
    period: periodMonth.slice(0, 7),
  }));
}

export const canAutomateBilling = (context: AccessContext): boolean =>
  can(context, "fees.configure") && hasAllBranches(context);
