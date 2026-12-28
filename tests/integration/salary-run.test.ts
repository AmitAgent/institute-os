import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  dailyCashbook,
  ExpenseError,
  listExpenses,
  methodReconciliation,
  monthlyMoneyOut,
  voidExpense,
} from "@/modules/finance";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  cancelAdvance,
  getStaffSalary,
  giveAdvance,
  lastDayOf,
  monthNumber,
  monthOf,
  paySalary,
  salaryMonth,
  saveSalaryDayRule,
  saveSalarySetup,
  staffPayments,
  voidSalary,
  type PaySalaryInput,
} from "@/modules/salary";
import {
  createLeaveType,
  createStaff,
  decideLeave,
  markStaffAttendance,
  requestLeave,
  setLeaveTypePaid,
} from "@/modules/staff";
import { educationWorld, type EducationWorld } from "./education-setup";

/** The monthly salary run and advances (ADR-0109), on a real database. */
let w: EducationWorld;
/** The month that ended last, and the one before. */
let month: string;
let earlier: string;
let n = 0;
const db = () => w.handle.db;
const reason = (r: string) => expect.objectContaining({ reason: r });

/** A new driver with 30,000 rupees a month, no sign-in. */
async function person(more: Record<string, string> = {}): Promise<string> {
  const { id } = await createStaff(db(), w.ctx.owner, {
    fullName: `Test Person ${++n}`,
    homeBranchId: w.ids.north!,
    employmentStatus: "active",
    ...more,
  });
  return id;
}
const salary = (staffId: string, monthly = "30000") =>
  saveSalarySetup(db(), w.ctx.accountant, {
    staffId,
    from: earlier,
    monthly,
    payDay: "7",
    items: [],
  });
const due = async (staffId: string, of = month) =>
  (await salaryMonth(db(), w.ctx.accountant, of)).toPay.find(
    (r) => r.staffId === staffId,
  );
const pay = (
  staffId: string,
  seenPaise: number,
  more: Partial<PaySalaryInput> = {},
  who = w.ctx.accountant,
) =>
  paySalary(db(), who, {
    staffId,
    month,
    seenPaise,
    method: "upi",
    reference: `UTR${++n}`,
    paidOn: w.today,
    ...more,
  });
const advance = (staffId: string, more = {}, who = w.ctx.accountant) =>
  giveAdvance(db(), who, {
    staffId,
    idempotencyKey: `advance-key-${++n}`,
    amount: "5000",
    instalment: "2000",
    firstMonth: earlier,
    method: "cash",
    reference: "",
    paidOn: w.today,
    ...more,
  });
const live = (staffId: string) =>
  w.sql<{ n: number }>(
    "select count(*)::int as n from salaries where staff_id = $1 and voided_at is null",
    [staffId],
  );

beforeAll(async () => {
  w = await educationWorld("salaryrun");
  // education-setup's day is today, so the last whole month is the one before.
  month = monthOf(monthNumber(w.today.slice(0, 7)) - 1);
  earlier = monthOf(monthNumber(month) - 1);
});
afterAll(async () => w?.close());
beforeEach(() => saveSalaryDayRule(db(), w.ctx.owner, "30"));

describe("who may", () => {
  it("nobody but the owner and the accountant sees, pays, voids or gives", async () => {
    const id = await person();
    await salary(id);
    const zero = "00000000-0000-4000-8000-000000000000";
    for (const who of [w.ctx.principal, w.ctx.coordinator, w.ctx.teacherA]) {
      for (const attempt of [
        () => salaryMonth(db(), who, month),
        () => staffPayments(db(), who, id),
        () => pay(id, 30_000_00, {}, who),
        () => advance(id, {}, who),
        () => voidSalary(db(), who, { salaryId: zero, reason: "mistake" }),
        () => cancelAdvance(db(), who, { advanceId: zero, reason: "mistake" }),
        () => saveSalaryDayRule(db(), who, "26"),
      ])
        await expect(attempt()).rejects.toThrow(AccessDeniedError);
    }
    // Only the owner decides what a day costs.
    await expect(
      saveSalaryDayRule(db(), w.ctx.accountant, "26"),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("only in the person's branches and institute", async () => {
    const id = await person();
    await salary(id);
    const south: AccessContext = {
      ...w.ctx.accountant,
      branchScope: { kind: "limited", branchIds: new Set([w.ids.south!]) },
    };
    expect(await salaryMonth(db(), south, month)).toMatchObject({
      toPay: [],
      notSet: [],
      paid: [],
    });
    for (const who of [south, w.ctx.ownerBeta]) {
      await expect(pay(id, 30_000_00, {}, who)).rejects.toThrow(
        reason("not_found"),
      );
      await expect(advance(id, {}, who)).rejects.toThrow(reason("not_found"));
    }
    const paid = await pay(id, 30_000_00);
    await expect(
      voidSalary(db(), south, { salaryId: paid.id!, reason: "mistake" }),
    ).rejects.toThrow(reason("not_found"));
  });

  it("nobody gives themselves an advance, except the owner", async () => {
    const id = await person();
    await w.sql("update staff set membership_id = $1 where id = $2", [
      w.ctx.accountant.membershipId,
      id,
    ]);
    await expect(advance(id)).rejects.toThrow(reason("own_advance"));
    await expect(advance(id, {}, w.ctx.owner)).resolves.toMatchObject({
      status: "given",
    });
  });
});

describe("working a month out", () => {
  it("takes unpaid leave and absence off by the owner's rule, and paid leave not", async () => {
    const id = await person();
    await salary(id);
    const type = async (name: string) =>
      (
        await createLeaveType(db(), w.ctx.principal, {
          name,
          yearlyAllowanceDays: "",
        })
      ).id;
    const paid = await type("Test casual");
    const unpaid = await type("Test without pay");
    await setLeaveTypePaid(db(), w.ctx.principal, {
      typeId: unpaid,
      paid: false,
    });
    const take = async (typeId: string, startsOn: string, endsOn: string) => {
      const { id: leaveId } = await requestLeave(db(), w.ctx.owner, {
        staffId: id,
        typeId,
        startsOn,
        endsOn,
        reason: "Test leave",
      });
      await decideLeave(db(), w.ctx.principal, {
        leaveId,
        decision: "approve",
      });
    };
    await take(paid, `${month}-05`, `${month}-06`);
    await take(unpaid, `${month}-10`, `${month}-11`);
    // Asked for, never approved: it does not count.
    await requestLeave(db(), w.ctx.owner, {
      staffId: id,
      typeId: unpaid,
      startsOn: `${month}-20`,
      endsOn: `${month}-22`,
      reason: "Test leave",
    });
    for (const [day, status] of [
      ["15", "absent"],
      ["16", "half_day"],
      ["17", "present"],
    ] as const)
      await markStaffAttendance(db(), w.ctx.principal, {
        staffId: id,
        day: `${month}-${day}`,
        status,
      });
    const row = (await due(id))!;
    expect(row.days).toMatchObject({ lostHalves: 7, paidLeaveHalves: 4 });
    expect(row.amounts).toMatchObject({
      leavePaise: 3_500_00,
      netPaise: 26_500_00,
    });
    await saveSalaryDayRule(db(), w.ctx.owner, "26");
    expect((await due(id))!.amounts.leavePaise).toBe(4_038_46);
    // Paid with one rule, it stays that way when the rule changes.
    await pay(id, 30_000_00 - 4_038_46);
    await saveSalaryDayRule(db(), w.ctx.owner, "calendar");
    const [kept] = await w.sql<{
      day_rule: string;
      leave_paise: string;
      lost_halves: number;
    }>(
      "select day_rule, leave_paise, lost_halves from salaries where staff_id = $1",
      [id],
    );
    expect(kept).toEqual({
      day_rule: "26",
      leave_paise: "403846",
      lost_halves: 7,
    });
  });

  it("lists who has no salary and who left without a date, instead of leaving them out", async () => {
    const none = await person();
    const gone = await person();
    await salary(gone);
    await w.sql("update staff set employment_status = 'left' where id = $1", [
      gone,
    ]);
    const joinsLater = await person({ joinedOn: w.today });
    await salary(joinsLater);
    const data = await salaryMonth(db(), w.ctx.accountant, month);
    expect(data.notSet.map((x) => x.staffId)).toContain(none);
    expect(data.noLeavingDate.map((x) => x.staffId)).toEqual([gone]);
    // Someone who had not joined yet is due nothing for that month.
    expect(JSON.stringify(data)).not.toContain(joinsLater);
    await expect(pay(none, 0)).resolves.toMatchObject({ status: "changed" });
  });

  it("the last month of someone who left is paid by the day, even when archived", async () => {
    const id = await person();
    await salary(id);
    await w.sql(
      "update staff set employment_status = 'left', left_on = $2, archived_at = now() where id = $1",
      [id, `${month}-10`],
    );
    const row = (await due(id))!;
    expect(row.days.employedDays).toBe(10);
    const days = Number(lastDayOf(month).slice(8));
    expect(row.amounts.netPaise).toBe(
      30_000_00 - Math.round((30_000_00 * (days - 10)) / days),
    );
    expect((await due(id, earlier))!.amounts.netPaise).toBe(30_000_00);
  });
});

describe("the month and the institute's clock", () => {
  it("a month can be paid from its last day, by India's date and not by UTC", async () => {
    const id = await person();
    await salary(id);
    const now = w.today.slice(0, 7);
    await expect(
      salaryMonth(db(), w.ctx.accountant, monthOf(monthNumber(now) + 1)),
    ).rejects.toThrow(reason("month"));
    const current = await salaryMonth(db(), w.ctx.accountant, now);
    expect(current.canPay).toBe(w.today === lastDayOf(now));
    if (!current.canPay)
      await expect(pay(id, 30_000_00, { month: now })).rejects.toThrow(
        reason("too_early"),
      );
    // The day itself comes from the database in the institute's zone: 18:29 and 18:31 UTC are two days in India.
    const [row] = await w.sql<{ before: string; after: string }>(
      `select ('2026-08-31T18:29:00Z'::timestamptz at time zone timezone)::date::text as before,
              ('2026-08-31T18:31:00Z'::timestamptz at time zone timezone)::date::text as after
       from tenant_settings where tenant_id = $1`,
      [w.ids.alpha],
    );
    expect(row).toEqual({ before: "2026-08-31", after: "2026-09-01" });
  });

  it("refuses a payment day in the future or before the month", async () => {
    const id = await person();
    await salary(id);
    await expect(
      pay(id, 30_000_00, { paidOn: `${monthOf(monthNumber(month) + 3)}-01` }),
    ).rejects.toThrow(reason("future"));
    await expect(
      pay(id, 30_000_00, { paidOn: `${earlier}-28` }),
    ).rejects.toThrow(reason("before_month"));
    await expect(
      pay(id, 30_000_00, { method: "upi", reference: " " }),
    ).rejects.toThrow(/reference/);
  });
});

describe("paying once", () => {
  it("one salary per person and month, also when pressed three times at once", async () => {
    const id = await person();
    await salary(id);
    const results = await Promise.all([1, 2, 3].map(() => pay(id, 30_000_00)));
    expect(results.map((r) => r.status).sort()).toEqual([
      "already",
      "already",
      "paid",
    ]);
    expect((await live(id))[0]!.n).toBe(1);
    const [spent] = await w.sql<{ n: number }>(
      "select count(*)::int as n from expenses where id in (select expense_id from salaries where staff_id = $1)",
      [id],
    );
    expect(spent!.n).toBe(1);
    // The database would refuse a second one too.
    await expect(
      w.sql(
        `insert into salaries (tenant_id, staff_id, branch_id, setup_id, month, staff_name, day_rule, month_days, employed_days, lost_halves,
           paid_leave_halves, monthly_paise, allowances_paise, not_employed_paise, leave_paise, deductions_paise, advance_paise, net_paise,
           method, paid_on, expense_id, paid_by_user_id)
         select tenant_id, staff_id, branch_id, setup_id, month, staff_name, day_rule, month_days, employed_days, lost_halves,
           paid_leave_halves, monthly_paise, allowances_paise, not_employed_paise, leave_paise, deductions_paise, advance_paise, net_paise,
           method, paid_on, expense_id, paid_by_user_id from salaries where staff_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/salaries_one_per_month/);
    // The next month is another salary.
    await expect(pay(id, 30_000_00, { month: earlier })).resolves.toMatchObject(
      { status: "paid" },
    );
  });

  it("pays nothing when the amount is no longer the one on the screen", async () => {
    const id = await person();
    await salary(id);
    const seen = (await due(id))!.amounts.netPaise;
    await markStaffAttendance(db(), w.ctx.principal, {
      staffId: id,
      day: `${month}-12`,
      status: "absent",
    });
    expect(await pay(id, seen)).toEqual({ status: "changed", id: null });
    expect((await live(id))[0]!.n).toBe(0);
    expect(await pay(id, seen - 1_000_00)).toMatchObject({ status: "paid" });
  });

  it("a paid salary never changes; voiding it frees the month", async () => {
    const id = await person();
    await salary(id);
    const first = await pay(id, 30_000_00);
    for (const statement of [
      "update salaries set net_paise = 1, monthly_paise = 1",
      "delete from salaries",
      "update salary_advance_recoveries set amount_paise = 1",
    ]) {
      if (statement.includes("recoveries")) await advanceWithRecovery();
      await expect(w.sql(statement), statement).rejects.toThrow();
    }
    await voidSalary(db(), w.ctx.accountant, {
      salaryId: first.id!,
      reason: "Wrong person",
    });
    await expect(
      voidSalary(db(), w.ctx.accountant, {
        salaryId: first.id!,
        reason: "Again",
      }),
    ).rejects.toThrow(reason("voided"));
    const [expense] = await w.sql<{ void_reason: string }>(
      "select e.void_reason from expenses e join salaries s on s.expense_id = e.id where s.id = $1",
      [first.id],
    );
    expect(expense!.void_reason).toBe("Wrong person");
    expect(await pay(id, 30_000_00)).toMatchObject({ status: "paid" });
  });
  async function advanceWithRecovery() {
    const id = await person();
    await salary(id);
    await advance(id);
    await pay(id, 28_000_00);
  }
});

describe("advances", () => {
  it("are taken back in instalments until nothing is owed", async () => {
    const id = await person();
    await salary(id);
    await advance(id);
    const balance = async () =>
      (await staffPayments(db(), w.ctx.accountant, id)).advances[0]!
        .balancePaise;
    expect(await balance()).toBe(5_000_00);
    expect((await due(id, earlier))!.amounts.advancePaise).toBe(2_000_00);
    await pay(id, 28_000_00, { month: earlier });
    expect(await balance()).toBe(3_000_00);
    const paid = await pay(id, 28_000_00);
    expect(await balance()).toBe(1_000_00);
    // Voiding a salary makes its instalment owed again; paying it again takes it back once.
    await voidSalary(db(), w.ctx.accountant, {
      salaryId: paid.id!,
      reason: "Wrong method",
    });
    expect(await balance()).toBe(3_000_00);
    await pay(id, 28_000_00);
    expect(await balance()).toBe(1_000_00);
  });

  it("wait for their first month, and never make a salary negative", async () => {
    const id = await person();
    await salary(id, "1000");
    await advance(id, { firstMonth: month });
    expect((await due(id, earlier))!.amounts.advancePaise).toBe(0);
    const row = (await due(id))!;
    expect(row).toMatchObject({
      amounts: { advancePaise: 1_000_00, netPaise: 0 },
      advanceLeftPaise: 4_000_00,
    });
    // Nothing to hand over: the month is closed without an expense.
    expect(await pay(id, 0, { method: "", reference: "" })).toMatchObject({
      status: "paid",
    });
    const [kept] = await w.sql<{ expense_id: string | null }>(
      "select expense_id from salaries where staff_id = $1",
      [id],
    );
    expect(kept!.expense_id).toBeNull();
  });

  it("the last salary takes back everything still owed", async () => {
    const id = await person();
    await salary(id);
    await advance(id);
    await w.sql(
      "update staff set employment_status = 'left', left_on = $2 where id = $1",
      [id, lastDayOf(month)],
    );
    expect((await due(id))!.amounts.advancePaise).toBe(5_000_00);
  });

  it("a leaver's last salary takes back at most that salary; the rest stays owed on their record", async () => {
    const id = await person();
    await salary(id, "3000");
    await advance(id);
    // One that was to start only after they left counts too.
    await advance(id, {
      amount: "1000",
      instalment: "500",
      firstMonth: w.today.slice(0, 7),
    });
    await w.sql(
      "update staff set employment_status = 'left', left_on = $2, archived_at = now() where id = $1",
      [id, lastDayOf(month)],
    );
    expect(await due(id)).toMatchObject({
      amounts: { advancePaise: 3_000_00, netPaise: 0 },
      advanceLeftPaise: 3_000_00,
    });
    expect(await pay(id, 0, { method: "", reference: "" })).toMatchObject({
      status: "paid",
    });
    const { advances } = await staffPayments(db(), w.ctx.accountant, id);
    expect(advances.map((a) => a.balancePaise)).toEqual([2_000_00, 1_000_00]);
    expect(await getStaffSalary(db(), w.ctx.accountant, id)).toMatchObject({
      left: true,
    });
    // No later month pays them, so nothing goes below zero afterwards either.
    expect(await due(id, w.today.slice(0, 7))).toBeUndefined();
    const [row] = await w.sql<{ net_paise: string }>(
      "select net_paise from salaries where staff_id = $1",
      [id],
    );
    expect(row!.net_paise).toBe("0");
  });

  it("the same form twice gives one advance; it can be cancelled only while nothing was taken back", async () => {
    const id = await person();
    await salary(id);
    const key = { idempotencyKey: "the-same-form-twice" };
    const both = await Promise.all([advance(id, key), advance(id, key)]);
    expect(both.map((x) => x.status).sort()).toEqual(["already", "given"]);
    const { id: advanceId } = both[0]!;
    await pay(id, 28_000_00);
    const cancel = (text = "Not handed over") =>
      cancelAdvance(db(), w.ctx.accountant, { advanceId, reason: text });
    await expect(cancel()).rejects.toThrow(reason("recovered"));
    const [paid] = (await staffPayments(db(), w.ctx.accountant, id)).salaries;
    await voidSalary(db(), w.ctx.accountant, {
      salaryId: paid!.id,
      reason: "Advance was wrong",
    });
    await cancel();
    await expect(cancel()).rejects.toThrow(reason("voided"));
    expect((await due(id))!.amounts.netPaise).toBe(30_000_00);
    await expect(advance(id, { instalment: "6000" })).rejects.toThrow(
      reason("instalment"),
    );
  });
});

describe("Expenses and the cashbook", () => {
  const day = () => ({ from: w.today, to: w.today });
  const out = async (who: AccessContext) =>
    (await dailyCashbook(db(), who, day())).totals.bank_transfer.outPaise;

  it("a salary is posted once, with its method, and an advance on the day it is given", async () => {
    const id = await person({ fullName: "Test Cashbook" });
    await salary(id);
    const before = await out(w.ctx.accountant);
    await advance(id, { method: "bank_transfer", reference: "NEFT-1" });
    expect(await out(w.ctx.accountant)).toBe(before + 5_000_00);
    const paid = await pay(id, 28_000_00, {
      method: "bank_transfer",
      reference: "NEFT-2",
    });
    expect(await out(w.ctx.accountant)).toBe(before + 33_000_00);
    const rows = (await listExpenses(db(), w.ctx.accountant, day())).filter(
      (e) => e.payee === "Test Cashbook",
    );
    expect(
      rows
        .map((e) => [e.categoryName, e.reference, e.amountPaise, e.salary])
        .sort(),
    ).toEqual([
      ["Salaries", "NEFT-1", 5_000_00, true],
      ["Salaries", "NEFT-2", 28_000_00, true],
    ]);
    // It is voided on the Salary page, so that the salary and the expense never disagree.
    await expect(
      voidExpense(db(), w.ctx.owner, {
        expenseId: rows[0]!.id,
        reason: "mistake",
      }),
    ).rejects.toThrow(ExpenseError);
    await voidSalary(db(), w.ctx.accountant, {
      salaryId: paid.id!,
      reason: "Bounced",
    });
    expect(await out(w.ctx.accountant)).toBe(before + 5_000_00);
  });

  it("the principal reads expenses, but finds no salary in any list, total or statement", async () => {
    const id = await person({ fullName: "Test Hidden" });
    await salary(id);
    await pay(id, 30_000_00, {
      method: "bank_transfer",
      reference: "NEFT-HIDDEN",
    });
    const months = { from: w.today.slice(0, 7), to: w.today.slice(0, 7) };
    const seen = async (who: AccessContext) =>
      JSON.stringify([
        await listExpenses(db(), who, day()),
        await methodReconciliation(db(), who, day(), "bank_transfer"),
        await monthlyMoneyOut(db(), who, months),
      ]);
    expect(await seen(w.ctx.accountant)).toMatch(/Test Hidden.*NEFT-HIDDEN/);
    expect(await seen(w.ctx.principal)).not.toMatch(
      /Test |NEFT|Salaries|3000000/,
    );
    expect(await out(w.ctx.principal)).toBe(0);
    const [hidden] = (await listExpenses(db(), w.ctx.accountant, day())).filter(
      (e) => e.payee === "Test Hidden",
    );
    // Not even its existence.
    await expect(
      voidExpense(
        db(),
        {
          ...w.ctx.principal,
          permissions: new Set([
            ...w.ctx.principal.permissions,
            "expenses.manage",
          ]),
        },
        { expenseId: hidden!.id, reason: "mistake" },
      ),
    ).rejects.toThrow(/not found/i);
  });
});

it("the activity log never holds an amount", async () => {
  const logs = await w.sql<{ action: string; text: string }>(
    `select action, coalesce(new_values::text, '') || coalesce(previous_values::text, '') as text from audit_logs
     where action like 'salary.%' or resource_type = 'expense'`,
  );
  expect(new Set(logs.map((l) => l.action))).toEqual(
    new Set([
      "salary.setup_saved",
      "salary.paid",
      "salary.voided",
      "salary.advance_given",
      "salary.advance_cancelled",
      "salary.day_rule_changed",
    ]),
  );
  for (const { text } of logs) {
    expect(text).not.toMatch(/paise/i);
    expect(text.replace(/[0-9a-f-]{36}/g, "")).not.toMatch(/\d{5,}/);
  }
});
