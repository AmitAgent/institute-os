import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
} from "@/modules/academics-coaching";
import { shiftDay } from "@/modules/attendance";
import {
  createFeeHead,
  createFeeStructure,
  cancelFeeInvoice,
  firstMonthFor,
  generateBills,
  generateFeeInvoice,
  getBillingAutomation,
  listBillingRuns,
  previewMonth,
  repairFeeAccounts,
  runAutomaticBilling,
  saveBillingAutomation,
  updateFeeStructure,
} from "@/modules/finance";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  queueDueReminders,
  saveReminderTiming,
  setRemindersApproved,
} from "@/modules/notifications/reminders";
import { importStudents, previewImport } from "@/modules/student-import";
import { createProgram, offerProgramAtBranch } from "@/modules/organisation";
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Phase 110 (ADR-0106): billing a whole month, automatic bills and reminder timing, on a real database. */
let w: EducationWorld;
let month: string;
let day: string;
const ids: Record<string, string> = {};
const db = () => w.handle.db;
const n = async (text: string, params: unknown[] = []) =>
  (
    await w.sql<{ n: number }>(`select count(*)::int as n from ${text}`, params)
  )[0]!.n;
const invoices = () =>
  n("fee_invoices where tenant_id = $1", [w.ctx.owner.tenantId]);
const nextMonth = (period: string, by = 1) => {
  const [y, m] = period.split("-").map(Number);
  const i = y! * 12 + m! - 1 + by;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};
const look = (period = month, context = w.ctx.accountant) =>
  previewMonth(db(), context, period);
const make = async (period = month, context = w.ctx.accountant) =>
  generateBills(db(), context, {
    period,
    seen: await previewMonth(db(), context, period),
  });
const account = async (student: string) =>
  (
    await w.sql<{ id: string }>(
      "select fa.id from fee_accounts fa join student_enrollments e on e.id = fa.enrollment_id join students s on s.id = e.student_id where s.full_name = $1",
      [student],
    )
  )[0]!.id;
const monthly = (over: Record<string, unknown>) =>
  createFeeStructure(db(), w.ctx.owner, {
    feeHeadId: ids.tuition!,
    branchProgramId: w.ids.pNorth!,
    name: "Tuition",
    amount: "1000",
    scheduleKind: "recurring",
    intervalMonths: 1,
    dueDay: 10,
    ...over,
  } as Parameters<typeof createFeeStructure>[2]);

const HEAD =
  "Student name,Date of birth,Gender,Class,Admission number,Guardian name,Relation,Phone,Email";
async function admit(names: string[], group: string) {
  const bytes = Buffer.from(
    [
      HEAD,
      ...names.map(
        (name, i) =>
          `${name},0${i + 1}/06/2014,Female,${group},,Parent of ${name},Mother,98${String(Math.abs(hash(name)) % 1e8).padStart(8, "0")},`,
      ),
    ].join("\n"),
  );
  const ready = await previewImport(db(), w.ctx.owner, bytes);
  if (ready.status !== "ready") throw new Error(JSON.stringify(ready));
  await importStudents(db(), w.ctx.owner, bytes, ready.fingerprint);
}
const hash = (text: string) =>
  [...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) | 0, 7);

beforeAll(async () => {
  w = await educationWorld("p110");
  const { owner } = w.ctx;
  // Students the shared world enrolled are not part of these tests.
  await w.sql("update student_enrollments set status = 'withdrawn'");
  await admit(["Bill A", "Bill B", "Bill C"], "Class 5 A");
  await admit(["Bill D", "Bill E"], "Class 5 B");
  day = (
    await w.sql<{ d: string }>(
      "select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as d",
    )
  )[0]!.d;
  month = day.slice(0, 7);
  for (const [key, name] of [
    ["tuition", "Tuition"],
    ["exam", "Exam"],
    ["admission", "Admission"],
  ] as const)
    ids[key] = (await createFeeHead(db(), owner, { name })).id;
}, 120_000);
afterAll(() => w?.close());

describe("a month by button", () => {
  it("shows who has no fee set, and makes nothing for them", async () => {
    const seen = await look();
    expect(seen).toMatchObject({ count: 0, totalPaise: 0, already: 0 });
    expect(seen.noFee.count).toBe(5);
    expect(seen.noFee.groups.map((g) => [g.label, g.count])).toEqual([
      ["Class 5", 5],
    ]);
    expect(seen.noFee.students.map((s) => s.studentName)).toEqual([
      "Bill A",
      "Bill B",
      "Bill C",
      "Bill D",
      "Bill E",
    ]);
    expect(await make()).toEqual({ status: "changed" });
    expect(await invoices()).toBe(0);
  });

  it("is for who may make bills, in their branches", async () => {
    ids.structure = (await monthly({ classId: w.ids.class5! })).id;
    await monthly({
      feeHeadId: ids.admission!,
      name: "Admission",
      amount: "500",
      scheduleKind: "one_time",
      intervalMonths: undefined,
    });
    await expect(look(month, w.ctx.teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    // The principal reads fees and does not make bills.
    const seen = await look(month, w.ctx.principal);
    expect(seen.count).toBe(5);
    await expect(
      generateBills(db(), w.ctx.principal, { period: month, seen }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const south = {
      ...w.ctx.accountant,
      branchScope: {
        kind: "limited" as const,
        branchIds: new Set([w.ids.south!]),
      },
    };
    const theirs = await look(month, south);
    expect([theirs.count, theirs.noFee.count]).toEqual([0, 0]);
    expect((await look(month, w.ctx.ownerBeta)).count).toBe(0);
    expect(await invoices()).toBe(0);
  });

  it("makes nothing when a fee changed after the preview", async () => {
    const seen = await look();
    expect(seen).toMatchObject({ count: 5, totalPaise: 750_000 });
    const terms = {
      name: "Tuition",
      scheduleKind: "recurring" as const,
      intervalMonths: 1,
      dueDay: 10,
    };
    await updateFeeStructure(db(), w.ctx.owner, ids.structure!, {
      ...terms,
      amount: "1200",
    });
    expect(
      await generateBills(db(), w.ctx.accountant, { period: month, seen }),
    ).toEqual({ status: "changed" });
    expect(await invoices()).toBe(0);
  });

  it("makes every bill once, exactly as previewed, with a log entry each", async () => {
    // One student's bill was already made by hand, and one has a concession of 25% on tuition.
    await generateFeeInvoice(db(), w.ctx.accountant, {
      feeAccountId: await account("Bill A"),
    });
    const [type] = await w.sql<{ id: string }>(
      "insert into fee_concession_types (tenant_id, name, category) values ($1, 'Sibling', 'sibling') returning id",
      [w.ctx.owner.tenantId],
    );
    await w.sql(
      `insert into fee_concessions (tenant_id, fee_account_id, branch_id, type_id, fee_head_id, basis, percent_bp, from_month,
         reason, status, proposed_by_user_id, decided_by_user_id, decided_at)
       values ($1, $2, $3, $4, $5, 'percent', 2500, $6, 'Two children here', 'proposed', $7, null, null)`,
      [
        w.ctx.owner.tenantId,
        await account("Bill B"),
        w.ids.north,
        type!.id,
        ids.tuition,
        `${month}-01`,
        w.ctx.owner.userId,
      ],
    );
    await w.sql(
      "update fee_concessions set status = 'approved', decided_by_user_id = $1, decided_at = now()",
      [w.ctx.owner.userId],
    );
    const seen = await look();
    // 1,200 + 500 each; 300 less for Bill B.
    expect(seen).toMatchObject({
      count: 4,
      totalPaise: 650_000,
      already: 1,
      cancelled: 0,
    });
    expect(seen.noFee.count).toBe(0);

    // Two people press the button together.
    const results = await Promise.all([
      generateBills(db(), w.ctx.accountant, { period: month, seen }),
      generateBills(db(), w.ctx.owner, { period: month, seen }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["changed", "done"]);
    expect(await invoices()).toBe(5);
    const bills = await w.sql<{ number: string; total: string; due: string }>(
      `select i.invoice_number as number, i.due_on::text as due,
         (select sum(amount_paise) from fee_invoice_items where invoice_id = i.id)::text as total
       from fee_invoices i order by i.invoice_number`,
    );
    expect(new Set(bills.map((b) => b.number)).size).toBe(5);
    expect(bills.map((b) => b.number)).toEqual(
      [1, 2, 3, 4, 5].map((i) => `INV-00000${i}`),
    );
    expect(bills.map((b) => Number(b.total)).sort((a, b) => a - b)).toEqual([
      140_000, 170_000, 170_000, 170_000, 170_000,
    ]);
    expect(new Set(bills.map((b) => b.due))).toEqual(new Set([`${month}-10`]));
    expect(
      await n(
        "audit_logs where action = 'fee_invoice.generated' and tenant_id = $1",
        [w.ctx.owner.tenantId],
      ),
    ).toBe(5);
    const [run] = await listBillingRuns(db(), w.ctx.owner);
    expect(run).toMatchObject({
      kind: "manual",
      period: month,
      invoices: 4,
      totalPaise: 650_000,
    });
    await expect(
      w.sql("update fee_billing_runs set invoices = 0"),
    ).rejects.toThrow();

    expect(await look()).toMatchObject({ count: 0, already: 5 });
    expect(await make()).toEqual({ status: "changed" });
  });

  it("does not bill a cancelled month again, and charges a one-time fee once", async () => {
    const [bill] = await w.sql<{ id: string }>(
      "select id from fee_invoices where fee_account_id = $1",
      [await account("Bill C")],
    );
    await cancelFeeInvoice(db(), w.ctx.accountant, {
      invoiceId: bill!.id,
      reason: "On leave this month",
    });
    expect(await look()).toMatchObject({ count: 0, already: 4, cancelled: 1 });
    // Next month: tuition only, but Bill C's cancelled admission fee was never charged.
    const next = await look(nextMonth(month));
    expect(next).toMatchObject({
      count: 5,
      totalPaise: 5 * 120_000 - 30_000 + 50_000,
    });
  });

  it("leaves out students two fees clash for, and says which fee", async () => {
    const { owner } = w.ctx;
    const coaching = await createProgram(db(), owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    });
    const pair = await offerProgramAtBranch(db(), owner, {
      branchId: w.ids.north!,
      programId: coaching.id,
    });
    const batches: string[] = [];
    for (const name of ["Maths", "Physics"]) {
      const course = await createCourse(db(), owner, {
        branchProgramId: pair.id,
        name,
      });
      batches.push(
        (
          await createBatch(db(), owner, {
            courseId: course.id,
            name: "Morning",
            slots: [{ weekday: 1, startsAt: "07:00", endsAt: "08:00" }],
          })
        ).id,
      );
      await monthly({
        branchProgramId: pair.id,
        courseId: course.id,
        name: `${name} fee`,
      });
    }
    await admit(["Clash G"], "Maths – Morning");
    const [enrollment] = await w.sql<{ id: string }>(
      "select e.id from student_enrollments e join students s on s.id = e.student_id where s.full_name = 'Clash G'",
    );
    // One course: an ordinary bill. Two courses with the same kind of fee: the app does not guess.
    expect((await look()).count).toBe(1);
    await assignEnrollmentToBatch(db(), owner, {
      enrollmentId: enrollment!.id,
      batchId: batches[1]!,
    });
    const seen = await look();
    expect(seen.count).toBe(0);
    expect(seen.conflicts).toMatchObject({
      count: 1,
      students: [
        {
          studentName: "Clash G",
          group: "Maths, Physics",
          feeHeadName: "Tuition",
        },
      ],
    });
    for (const bad of ["2026", "2026-13", nextMonth(month, 13)])
      await expect(look(bad)).rejects.toThrow();
    await setEnrollmentStatus(
      db(),
      owner,
      enrollment!.id,
      "withdrawn",
      "Left the coaching",
    );
  });
});

describe("automatic bills", () => {
  const save = (
    automatic: boolean,
    billingDay: number | string,
    who = w.ctx.owner,
  ) => saveBillingAutomation(db(), who, { automatic, billingDay });
  const run = (on: string) => runAutomaticBilling(db(), on);

  it("starts with a day still to come", () => {
    expect(firstMonthFor("2026-12-05", 5)).toBe("2026-12");
    expect(firstMonthFor("2026-12-06", 5)).toBe("2027-01");
  });

  it("is off, and only the owner switches it on, for a day every month has", async () => {
    expect(await getBillingAutomation(db(), w.ctx.accountant)).toEqual({
      automatic: false,
      billingDay: 1,
      nextOn: null,
    });
    expect(await run(day)).toEqual({
      institutes: 0,
      bills: 0,
      accountsOpened: 0,
      failed: 0,
    });
    for (const who of [w.ctx.accountant, w.ctx.principal, w.ctx.teacherA])
      await expect(save(true, 5, who)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    for (const bad of [0, 29, "", "x"])
      await expect(save(true, bad)).rejects.toThrow();
  });

  it("bills once a month, on the day or later, never before, and records who switched it on", async () => {
    await save(true, 5);
    // Start two months from now, whatever today is.
    const period = nextMonth(month, 2);
    await w.sql("update fee_billing_settings set first_month = $1", [
      `${period}-01`,
    ]);
    expect((await getBillingAutomation(db(), w.ctx.owner)).nextOn).toBe(
      `${period}-05`,
    );
    const before = await invoices();
    expect(await run(`${nextMonth(month)}-20`)).toMatchObject({ bills: 0 });
    expect(await run(`${period}-04`)).toMatchObject({ bills: 0 });
    expect(await invoices()).toBe(before);

    // The server was off on the 5th; two schedulers then start together.
    const both = await Promise.all([run(`${period}-07`), run(`${period}-07`)]);
    expect(both.map((x) => x.bills).sort()).toEqual([0, 5]);
    expect(await invoices()).toBe(before + 5);
    const [last] = await listBillingRuns(db(), w.ctx.owner);
    expect(last).toMatchObject({ kind: "automatic", period, invoices: 5 });
    const [entry] = await w.sql<{
      actor_user_id: string | null;
      source: string;
    }>(
      "select actor_user_id, source from audit_logs where action = 'fee_billing.month_billed' and new_values->>'kind' = 'automatic'",
    );
    expect(entry).toEqual({ actor_user_id: null, source: "script" });

    // A student who joins later waits for the button; another day of the month bills nothing twice.
    await admit(["Late F"], "Class 5 A");
    await save(true, 20);
    await w.sql("update fee_billing_settings set first_month = $1", [
      `${period}-01`,
    ]);
    expect(await run(`${period}-21`)).toMatchObject({ bills: 0 });
    expect(await look(period)).toMatchObject({ count: 1, already: 5 });
    expect((await getBillingAutomation(db(), w.ctx.owner)).nextOn).toBe(
      `${nextMonth(period)}-20`,
    );
  });

  it("makes a whole month or nothing, and one institute's failure does not stop another", async () => {
    const period = nextMonth(month, 3);
    await saveBillingAutomation(db(), w.ctx.ownerBeta, {
      automatic: true,
      billingDay: 20,
    });
    await w.sql("update fee_billing_settings set first_month = $1", [
      `${period}-01`,
    ]);
    const before = await invoices();
    // The very last step fails for the first institute.
    await w.asOwner(
      `create function p110_fail() returns trigger as $$ begin
         if new.tenant_id = '${w.ctx.owner.tenantId}' then raise exception 'boom'; end if; return new; end $$ language plpgsql`,
    );
    await w.asOwner(
      "create trigger p110_fail before insert on fee_billing_runs for each row execute function p110_fail()",
    );
    expect(await run(`${period}-20`)).toEqual({
      institutes: 1,
      bills: 0,
      accountsOpened: 0,
      failed: 1,
    });
    expect(await invoices()).toBe(before);
    await w.asOwner("drop trigger p110_fail on fee_billing_runs");
    expect(await run(`${period}-20`)).toEqual({
      institutes: 1,
      bills: 6,
      accountsOpened: 0,
      failed: 0,
    });
  });

  it("stops when it is switched off", async () => {
    await save(false, 20);
    expect(await run(`${nextMonth(month, 4)}-25`)).toMatchObject({ bills: 0 });
    expect((await getBillingAutomation(db(), w.ctx.owner)).nextOn).toBeNull();
  });
});

describe("reminder timing", () => {
  let due: string;
  const at = (days: number) =>
    // Noon in India on the day that is `days` after the due date.
    new Date(`${shiftDay(due, days)}T06:30:00Z`);
  const queue = (days: number, limit?: number) =>
    queueDueReminders(db(), w.ctx.owner.tenantId, at(days), limit);

  beforeAll(async () => {
    // Only this month's four live bills are looked at: later ones are not due on the days used here.
    due = `${month}-10`;
    await setRemindersApproved(db(), w.ctx.owner, true);
    await w.sql(
      "insert into notification_event_channels (tenant_id, event, channel, enabled, updated_by_user_id) values ($1, 'reminder', 'email', true, $2)",
      [w.ctx.owner.tenantId, w.ctx.owner.userId],
    );
  });
  /** The app never deletes a job; the tests start each case without any. */
  const noJobs = async () => {
    await w.asOwner("alter table notification_jobs disable trigger user");
    await w.sql("delete from notification_jobs");
    await w.asOwner("alter table notification_jobs enable trigger user");
  };
  beforeEach(noJobs);

  it("needs messages.manage and sensible days", async () => {
    await expect(
      saveReminderTiming(db(), w.ctx.accountant, {
        every: "week",
        firstAfterDays: 3,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    for (const [every, firstAfterDays] of [
      ["daily", 3],
      ["week", 0],
      ["week", 61],
      ["week", ""],
    ] as const)
      await expect(
        saveReminderTiming(db(), w.ctx.owner, { every, firstAfterDays }),
      ).rejects.toThrow();
  });

  it("sends the first after the chosen days, then every week, 2 weeks or month", async () => {
    for (const [every, gap] of [
      ["week", 7],
      ["two_weeks", 14],
    ] as const) {
      await noJobs();
      await saveReminderTiming(db(), w.ctx.owner, { every, firstAfterDays: 3 });
      expect(await queue(2), every).toBe(0);
      expect(await queue(3), every).toBe(4);
      expect(await queue(3), every).toBe(0);
      expect(await queue(3 + gap - 1), every).toBe(0);
      expect(await queue(3 + gap), every).toBe(4);
    }
    await noJobs();
    await saveReminderTiming(db(), w.ctx.owner, {
      every: "month",
      firstAfterDays: 1,
    });
    expect(await queue(1)).toBe(4);
    // Due on the 10th, so the 11th, then the 11th of the next month: from here other months' bills are due too.
    const sent = (
      await w.sql<{ resource_id: string }>(
        "select resource_id from notification_jobs",
      )
    ).map((x) => x.resource_id);
    const nextOn = Math.round(
      (Date.parse(`${nextMonth(month)}-11`) - Date.parse(`${month}-10`)) /
        86_400_000,
    );
    const again = async () =>
      n(
        "notification_jobs where resource_id = any($1) and idempotency_key like $2",
        [sent, `%:day:${nextMonth(month)}-%`],
      );
    await queue(nextOn - 1);
    expect(await again()).toBe(0);
    await queue(nextOn);
    expect(await again()).toBe(4);
  });

  it("goes on with the others after a full batch", async () => {
    await saveReminderTiming(db(), w.ctx.owner, {
      every: "week",
      firstAfterDays: 1,
    });
    expect(await queue(1, 3)).toBe(3);
    expect(await queue(1, 3)).toBe(1);
    expect(await queue(1, 3)).toBe(0);
  });

  it("does not remind again too soon after a reminder from before this change", async () => {
    const [bill] = await w.sql<{ id: string }>(
      "select id from fee_invoices where fee_account_id = $1",
      [await account("Bill A")],
    );
    await w.sql(
      "insert into notification_jobs (tenant_id, event, channel, resource_type, resource_id, idempotency_key, created_at) values ($1, 'reminder', 'email', 'fee_invoice', $2, 'invoice:x:week:2900', $3)",
      [w.ctx.owner.tenantId, bill!.id, at(1).toISOString()],
    );
    expect(await queue(4)).toBe(3);
  });

  it("does not ask for what was written off", async () => {
    const accountId = await account("Bill A");
    await w.sql(
      `insert into fee_adjustments (tenant_id, invoice_id, fee_account_id, branch_id, kind, amount_paise, reason, created_by_user_id)
       select tenant_id, id, fee_account_id, branch_id, 'write_off', 170000, 'Given up', $2 from fee_invoices
       where fee_account_id = $1 and period_month = $3`,
      [accountId, w.ctx.owner.userId, `${month}-01`],
    );
    expect(await queue(1)).toBe(3);
  });
});

describe("active students without a fee account", () => {
  /** Enrolled by a script that wrote the tables itself, as really happened: active, in a class, with no fee account. */
  async function enrolBehindTheApp(name: string) {
    const { tenantId, userId } = w.ctx.owner;
    const [student] = await w.sql<{ id: string }>(
      "insert into students (tenant_id, full_name) values ($1, $2) returning id",
      [tenantId, name],
    );
    const [enrollment] = await w.sql<{ id: string }>(
      "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5) returning id",
      [tenantId, student!.id, w.ids.pNorth, w.ids.north, userId],
    );
    await w.sql(
      `insert into enrollment_placements (tenant_id, enrollment_id, branch_program_id, branch_id, academic_year_id, class_id, section_id, placed_by_user_id)
       select p.tenant_id, $1, p.branch_program_id, p.branch_id, p.academic_year_id, p.class_id, p.section_id, $2
       from enrollment_placements p join student_enrollments e on e.id = p.enrollment_id join students s on s.id = e.student_id
       where s.full_name = 'Bill A' and p.ended_at is null`,
      [enrollment!.id, userId],
    );
    return enrollment!.id;
  }
  const accounts = () =>
    n("fee_accounts where tenant_id = $1", [w.ctx.owner.tenantId]);

  it("are shown in the preview, repaired after a confirmation, and then billed", async () => {
    // Everyone who has an account is billed first, so that what is left is only about the missing accounts.
    if ((await look()).count > 0) expect((await make()).status).toBe("done");
    const hidden = [
      await enrolBehindTheApp("Hidden H"),
      await enrolBehindTheApp("Hidden I"),
    ];
    const seen = await look();
    expect(seen).toMatchObject({ count: 0, noAccount: { count: 2 } });
    expect(seen.noAccount.students.map((s) => s.studentName)).toEqual([
      "Hidden H",
      "Hidden I",
    ]);

    // Only who may make bills, only in their branches, and only the number they saw.
    const before = await accounts();
    await expect(
      repairFeeAccounts(db(), w.ctx.principal, 2),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const south = {
      ...w.ctx.accountant,
      branchScope: {
        kind: "limited" as const,
        branchIds: new Set([w.ids.south!]),
      },
    };
    expect((await look(month, south)).noAccount.count).toBe(0);
    for (const [who, count] of [
      [south, 2],
      [w.ctx.ownerBeta, 2],
      [w.ctx.accountant, 1],
    ] as const)
      expect(await repairFeeAccounts(db(), who, count)).toEqual({
        status: "changed",
      });
    expect(await accounts()).toBe(before);

    // Two people press Repair together: each account is opened once.
    const both = await Promise.all([
      repairFeeAccounts(db(), w.ctx.accountant, 2),
      repairFeeAccounts(db(), w.ctx.accountant, 2),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["changed", "done"]);
    expect(await accounts()).toBe(before + 2);
    expect(
      await w.sql(
        "select actor_user_id, source from audit_logs where action = 'fee_account.opened' and new_values->>'enrollmentId' = any($1)",
        [hidden],
      ),
    ).toEqual(
      hidden.map(() => ({
        actor_user_id: w.ctx.accountant.userId,
        source: "app",
      })),
    );

    // 1,200 tuition and 500 admission each.
    expect(await look()).toMatchObject({
      count: 2,
      totalPaise: 340_000,
      noAccount: { count: 0 },
    });
    expect(await make()).toMatchObject({ status: "done", count: 2 });
  });

  it("a bill run without a repair says how many it left out", async () => {
    await enrolBehindTheApp("Hidden J");
    const period = nextMonth(month);
    expect(await make(period)).toMatchObject({ status: "done" });
    const [last] = await listBillingRuns(db(), w.ctx.owner);
    expect(last).toMatchObject({ period, noAccount: 1, accountsOpened: 0 });
  });

  it("the automatic run opens the accounts first, bills everyone, and reports it", async () => {
    const { owner } = w.ctx;
    const period = nextMonth(month, 5);
    const missing = await enrolBehindTheApp("Hidden K");
    await saveBillingAutomation(db(), owner, {
      automatic: true,
      billingDay: 5,
    });
    await w.sql("update fee_billing_settings set first_month = $1", [
      `${period}-01`,
    ]);
    const active = await n(
      "student_enrollments where tenant_id = $1 and status = 'active'",
      [owner.tenantId],
    );
    // Hidden J from the test before, and Hidden K.
    expect(await runAutomaticBilling(db(), `${period}-05`)).toMatchObject({
      accountsOpened: 2,
      failed: 0,
    });
    const [last] = await listBillingRuns(db(), owner);
    expect(last).toMatchObject({
      kind: "automatic",
      period,
      accountsOpened: 2,
      noAccount: 0,
    });
    // Nobody is unaccounted for: billed, or named as a clash or without a fee.
    expect(last!.invoices + last!.conflicts + last!.noFee).toBe(active);
    expect(
      await w.sql(
        "select actor_user_id, source from audit_logs where action = 'fee_account.opened' and new_values->>'enrollmentId' = $1",
        [missing],
      ),
    ).toEqual([{ actor_user_id: null, source: "script" }]);
    expect(
      await n(
        "fee_invoices i join fee_accounts fa on fa.id = i.fee_account_id where fa.enrollment_id = $1 and i.period_month = $2",
        [missing, `${period}-01`],
      ),
    ).toBe(1);
  });
});
