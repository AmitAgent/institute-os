import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { SalaryDayRule, SalaryMethod } from "@/lib/db/schema/salary";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  postSalaryExpense,
  voidSalaryExpense,
} from "@/modules/finance/expenses";
import { formatPeriod } from "@/modules/finance/format";
import { idSchema } from "@/modules/finance/validators";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import {
  loadAdvances,
  needsReference,
  paymentFields,
  voidReason,
} from "./advances";
import {
  countDays,
  lastDayOf,
  workOutSalary,
  type MonthDays,
  type SalaryAmounts,
} from "./calculate";
import { SalaryError } from "./errors";
import {
  lockPerson,
  monthNumber,
  monthOf,
  monthSchema,
  setupsForMonth,
  visiblePerson,
} from "./setup";

/**
 * The salaries of a month (ADR-0109): work them out from attendance and approved leave, look, pay one by one.
 *
 * - Everything is worked out again when "Pay" is pressed. If the amount is no longer the one on the screen, nothing is
 *   paid and the new amount is shown.
 * - One salary per person and month: the person's row is locked, and a unique index stands behind it.
 * - A paid salary keeps a full copy of how it was worked out. A mistake is voided with a reason: its expense is voided,
 *   what it took back of an advance is owed again, and the month can be paid again.
 */
const s = schema.staff;
const b = schema.branches;
const sal = schema.salaries;
const lr = schema.leaveRequests;
const lt = schema.leaveTypes;
const at = schema.staffAttendance;
const settings = schema.salarySettings;
const m = messages.salary;

export async function salaryDayRule(
  db: DbExecutor,
  tenantId: string,
): Promise<SalaryDayRule> {
  const [row] = await db
    .select({ rule: settings.dayRule })
    .from(settings)
    .where(eq(settings.tenantId, tenantId));
  return row?.rule ?? "calendar";
}

/** Only the owner decides what an unpaid day costs. It counts for salaries not paid yet. Audited. */
export const canSetDayRule = (context: AccessContext) =>
  can(context, "salary.manage") && can(context, "roles.manage");

export async function saveSalaryDayRule(
  db: Database,
  context: AccessContext,
  input: string,
): Promise<void> {
  assertCan(context, "salary.manage");
  assertCan(context, "roles.manage");
  const dayRule = z.enum(schema.SALARY_DAY_RULES, m.chooseRule).parse(input);
  const { tenantId, userId } = context;
  await db.transaction(async (tx) => {
    const before = await salaryDayRule(tx, tenantId);
    if (before === dayRule) return;
    const values = { dayRule, updatedByUserId: userId, updatedAt: new Date() };
    await tx
      .insert(settings)
      .values({ tenantId, ...values })
      .onConflictDoUpdate({ target: settings.tenantId, set: values });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.day_rule_changed",
      resourceType: "salary_settings",
      resourceId: tenantId,
      previousValues: { dayRule: before },
      newValues: { dayRule },
    });
  });
}

export type SalaryToPay = {
  staffId: string;
  name: string;
  branchName: string;
  setupId: string;
  days: MonthDays;
  amounts: SalaryAmounts;
  /** What is still owed of advances after this salary. */
  advanceLeftPaise: number;
  /** The day this salary is due, `YYYY-MM-DD`. */
  dueOn: string;
};
export type PaidSalary = {
  id: string;
  staffId: string;
  name: string;
  month: string;
  netPaise: number;
  method: SalaryMethod | null;
  reference: string | null;
  paidOn: string;
};
type LeftOut = { staffId: string; name: string; branchName: string };
export type SalaryMonth = {
  month: string;
  rule: SalaryDayRule;
  /** From the month's last day on. */
  canPay: boolean;
  toPay: SalaryToPay[];
  paid: PaidSalary[];
  notSet: LeftOut[];
  /** Left, but without a leaving date, so nobody can say how much is due. */
  noLeavingDate: LeftOut[];
};

const checkMonth = (input: string, today: string): string => {
  const month = monthSchema.parse(input);
  if (month < "2000-01") throw new SalaryError("month");
  if (monthNumber(month) > monthNumber(today.slice(0, 7)))
    throw new SalaryError("month");
  return month;
};

async function workOut(
  db: DbExecutor,
  context: AccessContext,
  month: string,
  today: string,
  only?: SQL,
): Promise<Pick<SalaryMonth, "toPay" | "notSet" | "noLeavingDate" | "rule">> {
  const { tenantId } = context;
  const first = `${month}-01`;
  const last = lastDayOf(month);
  const all = await db
    .select({
      staffId: s.id,
      name: s.fullName,
      branchName: b.name,
      joinedOn: s.joinedOn,
      leftOn: s.leftOn,
      status: s.employmentStatus,
      archivedAt: s.archivedAt,
    })
    .from(s)
    .innerJoin(b, and(eq(b.tenantId, s.tenantId), eq(b.id, s.homeBranchId)))
    .where(
      and(
        eq(s.tenantId, tenantId),
        branchVisibility(context, s.homeBranchId),
        or(isNull(s.joinedOn), lte(s.joinedOn, last)),
        or(isNull(s.leftOn), gte(s.leftOn, first)),
        only,
      ),
    )
    .orderBy(asc(s.fullName), asc(s.id));
  const ids = all.map((p) => p.staffId);
  const [rule, setups, advances, paid, marks, leave] = await Promise.all([
    salaryDayRule(db, tenantId),
    setupsForMonth(db, tenantId, month, ids),
    loadAdvances(db, tenantId, ids),
    paidStaff(db, tenantId, month, ids),
    ids.length === 0
      ? []
      : db
          .select({ staffId: at.staffId, day: at.day, status: at.status })
          .from(at)
          .where(
            and(
              eq(at.tenantId, tenantId),
              inArray(at.staffId, ids),
              gte(at.day, first),
              lte(at.day, last),
            ),
          ),
    ids.length === 0
      ? []
      : db
          .select({
            staffId: lr.staffId,
            from: lr.startsOn,
            to: lr.endsOn,
            halfDay: lr.halfDay,
            paid: lt.paid,
          })
          .from(lr)
          .innerJoin(
            lt,
            and(eq(lt.tenantId, lr.tenantId), eq(lt.id, lr.typeId)),
          )
          .where(
            and(
              eq(lr.tenantId, tenantId),
              inArray(lr.staffId, ids),
              eq(lr.status, "approved"),
              lte(lr.startsOn, last),
              gte(lr.endsOn, first),
            ),
          ),
  ]);
  const out = {
    rule,
    toPay: [] as SalaryToPay[],
    notSet: [] as LeftOut[],
    noLeavingDate: [] as LeftOut[],
  };
  for (const person of all) {
    const { staffId, name, branchName, joinedOn, leftOn } = person;
    if (paid.has(staffId)) continue;
    const setup = setups.get(staffId);
    const gone = person.status === "left" || person.archivedAt !== null;
    if (gone && !leftOn) {
      if (setup) out.noLeavingDate.push({ staffId, name, branchName });
      continue;
    }
    if (!setup) {
      out.notSet.push({ staffId, name, branchName });
      continue;
    }
    const own = <T extends { staffId: string }>(list: T[]) =>
      list.filter((x) => x.staffId === staffId);
    const days = countDays({
      month,
      today,
      joinedOn,
      leftOn,
      marks: own(marks),
      leave: own(leave),
    });
    // The last salary takes back what it can, also of an advance that was to start later. The rest stays owed.
    const isLast = leftOn !== null && leftOn <= last;
    const owed = own(advances).filter(
      (a) => a.balancePaise > 0 && (isLast || a.firstMonth <= month),
    );
    const amounts = workOutSalary({
      monthlyPaise: setup.monthlyPaise,
      allowancesPaise: setup.allowancesPaise,
      deductionsPaise: setup.deductionsPaise,
      days,
      rule,
      advances: owed,
      last: isLast,
    });
    out.toPay.push({
      staffId,
      name,
      branchName,
      setupId: setup.id,
      days,
      amounts,
      advanceLeftPaise:
        own(advances).reduce((n, a) => n + a.balancePaise, 0) -
        amounts.advancePaise,
      dueOn: `${monthOf(monthNumber(month) + 1)}-${String(setup.payDay).padStart(2, "0")}`,
    });
  }
  return out;
}

async function paidStaff(
  db: DbExecutor,
  tenantId: string,
  month: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ staffId: sal.staffId })
    .from(sal)
    .where(
      and(
        eq(sal.tenantId, tenantId),
        eq(sal.month, `${month}-01`),
        inArray(sal.staffId, ids),
        isNull(sal.voidedAt),
      ),
    );
  return new Set(rows.map((r) => r.staffId));
}

const paidColumns = {
  id: sal.id,
  staffId: sal.staffId,
  name: sal.staffName,
  month: sal.month,
  netPaise: sal.netPaise,
  method: sal.method,
  reference: sal.reference,
  paidOn: sal.paidOn,
};

/** What a month's salaries are, and which are paid, in this person's branches. Changes nothing (`salary.read`). */
export async function salaryMonth(
  db: Database,
  context: AccessContext,
  input: string,
): Promise<SalaryMonth> {
  assertCan(context, "salary.read");
  const { tenantId } = context;
  const today = await institutionToday(db, tenantId);
  const month = checkMonth(input, today);
  const [worked, paid] = await Promise.all([
    workOut(db, context, month, today),
    db
      .select(paidColumns)
      .from(sal)
      .where(
        and(
          eq(sal.tenantId, tenantId),
          eq(sal.month, `${month}-01`),
          isNull(sal.voidedAt),
          branchVisibility(context, sal.branchId),
        ),
      )
      .orderBy(asc(sal.staffName), asc(sal.id)),
  ]);
  return {
    month,
    canPay: today >= lastDayOf(month),
    ...worked,
    paid: paid.map((x) => ({ ...x, month })),
  };
}

const paySchema = z
  .object({
    staffId: idSchema,
    month: monthSchema,
    /** The amount on the screen, in paise. */
    seenPaise: z.coerce.number().int().min(0),
    ...paymentFields,
    method: z.union([paymentFields.method, z.literal("")]),
  })
  .superRefine((v, ctx) => {
    // Nothing to hand over: no method is asked for.
    if (v.seenPaise === 0) return;
    if (v.method === "")
      ctx.addIssue({
        code: "custom",
        path: ["method"],
        message: m.chooseMethod,
      });
    else needsReference({ method: v.method, reference: v.reference }, ctx);
  });
export type PaySalaryInput = z.input<typeof paySchema>;
export type PaySalaryResult = {
  status: "paid" | "already" | "changed";
  id: string | null;
};

/** Pays one salary and posts it to Expenses, in one transaction (`salary.manage`). Audited without amounts. */
export async function paySalary(
  db: Database,
  context: AccessContext,
  input: PaySalaryInput,
): Promise<PaySalaryResult> {
  assertCan(context, "salary.manage");
  const data = paySchema.parse(input);
  const { tenantId, userId } = context;
  return db.transaction(async (tx) => {
    const today = await institutionToday(tx, tenantId);
    const month = checkMonth(data.month, today);
    if (today < lastDayOf(month)) throw new SalaryError("too_early");
    if (data.paidOn > today) throw new SalaryError("future");
    if (data.paidOn < `${month}-01`) throw new SalaryError("before_month");
    const person = await visiblePerson(tx, context, data.staffId);
    if (!person) throw new SalaryError("not_found");
    const { staffId } = person;
    await lockPerson(tx, tenantId, staffId);
    const [existing] = await tx
      .select({ id: sal.id })
      .from(sal)
      .where(
        and(
          eq(sal.tenantId, tenantId),
          eq(sal.staffId, staffId),
          eq(sal.month, `${month}-01`),
          isNull(sal.voidedAt),
        ),
      );
    if (existing) return { status: "already" as const, id: existing.id };
    const worked = await workOut(tx, context, month, today, eq(s.id, staffId));
    const due = worked.toPay[0];
    if (!due || due.amounts.netPaise !== data.seenPaise)
      return { status: "changed" as const, id: null };
    const { recoveries, ...amounts } = due.amounts;
    const { monthDays, employedDays, lostHalves, paidLeaveHalves } = due.days;
    const id = crypto.randomUUID();
    const method = amounts.netPaise > 0 && data.method ? data.method : null;
    const reference = method ? data.reference : null;
    const expenseId = method
      ? await postSalaryExpense(tx, context, {
          key: `salary:${id}`,
          branchId: person.branchId,
          amountPaise: amounts.netPaise,
          method,
          reference,
          paidOn: data.paidOn,
          payee: person.name,
          note: fill(m.salaryNote, { month: formatPeriod(month) }),
        })
      : null;
    await tx.insert(sal).values({
      id,
      tenantId,
      staffId,
      branchId: person.branchId,
      setupId: due.setupId,
      month: `${month}-01`,
      staffName: person.name,
      dayRule: worked.rule,
      monthDays,
      employedDays,
      lostHalves,
      paidLeaveHalves,
      ...amounts,
      method,
      reference,
      paidOn: data.paidOn,
      expenseId,
      paidByUserId: userId,
    });
    if (recoveries.length > 0)
      await tx
        .insert(schema.salaryAdvanceRecoveries)
        .values(recoveries.map((r) => ({ ...r, tenantId, salaryId: id })));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.paid",
      resourceType: "salary",
      resourceId: id,
      newValues: { staffId, month, method, paidOn: data.paidOn },
    });
    return { status: "paid" as const, id };
  });
}

/** Voids a salary paid by mistake (`salary.manage`, reason). The row stays. Audited. */
export async function voidSalary(
  db: Database,
  context: AccessContext,
  input: { salaryId: string; reason: string },
): Promise<void> {
  assertCan(context, "salary.manage");
  const reason = voidReason.parse(input.reason);
  const id = idSchema.safeParse(input.salaryId);
  if (!id.success) throw new SalaryError("not_found");
  const { tenantId, userId } = context;
  await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ staffId: sal.staffId })
      .from(sal)
      .where(
        and(
          eq(sal.tenantId, tenantId),
          eq(sal.id, id.data),
          branchVisibility(context, sal.branchId),
        ),
      );
    if (!found) throw new SalaryError("not_found");
    await lockPerson(tx, tenantId, found.staffId);
    const [row] = await tx
      .update(sal)
      .set({ voidedAt: new Date(), voidedByUserId: userId, voidReason: reason })
      .where(
        and(
          eq(sal.tenantId, tenantId),
          eq(sal.id, id.data),
          isNull(sal.voidedAt),
        ),
      )
      .returning({ month: sal.month, expenseId: sal.expenseId });
    if (!row) throw new SalaryError("voided");
    if (row.expenseId)
      await voidSalaryExpense(tx, context, row.expenseId, reason);
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.voided",
      resourceType: "salary",
      resourceId: id.data,
      newValues: { staffId: found.staffId, month: row.month.slice(0, 7) },
      reason,
    });
  });
}

/** One staff member's paid and voided salaries, newest month first, with their advances (`salary.read`). */
export async function staffPayments(
  db: Database,
  context: AccessContext,
  staffId: string,
) {
  assertCan(context, "salary.read");
  const person = await visiblePerson(db, context, staffId);
  if (!person) return { salaries: [], advances: [] };
  const [rows, advances] = await Promise.all([
    db
      .select({ ...paidColumns, voidReason: sal.voidReason })
      .from(sal)
      .where(
        and(
          eq(sal.tenantId, context.tenantId),
          eq(sal.staffId, person.staffId),
          branchVisibility(context, sal.branchId),
        ),
      )
      .orderBy(desc(sal.month), desc(sal.createdAt)),
    loadAdvances(db, context.tenantId, [person.staffId]),
  ]);
  return {
    salaries: rows.map((x) => ({ ...x, month: x.month.slice(0, 7) })),
    advances,
  };
}
