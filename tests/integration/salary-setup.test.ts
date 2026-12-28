import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shiftDay } from "@/modules/attendance";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  getStaffSalary,
  listSalaries,
  monthNumber,
  monthOf,
  SalaryError,
  saveSalarySetup,
  type SalarySetupInput,
} from "@/modules/salary";
import { archiveStaff, createStaff } from "@/modules/staff";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Salary setup (ADR-0109), on a real database. */
let w: EducationWorld;
let driver: string;
let month: string;
const later = (n: number) => monthOf(monthNumber(month) + n);
const db = () => w.handle.db;
const reason = (r: string) => expect.objectContaining({ reason: r });
const setup = (more: Partial<SalarySetupInput> = {}): SalarySetupInput => ({
  staffId: driver,
  from: month,
  monthly: "12,345.50",
  payDay: "7",
  items: [
    { kind: "allowance", name: "Travel", amount: "1,000" },
    { kind: "deduction", name: "Provident fund", amount: "345.50" },
  ],
  ...more,
});
/** The accountant with a staff record of their own. */
let accountantStaff: string;

beforeAll(async () => {
  w = await educationWorld("salarysetup");
  month = w.today.slice(0, 7);
  const person = (fullName: string, homeBranchId = w.ids.north!) =>
    createStaff(db(), w.ctx.owner, {
      fullName,
      homeBranchId,
      employmentStatus: "active",
      staffType: "driver",
    });
  driver = (await person("Test Driver")).id;
  accountantStaff = (await person("Test Accountant")).id;
  await w.sql("update staff set membership_id = $1 where id = $2", [
    w.ctx.accountant.membershipId,
    accountantStaff,
  ]);
});
afterAll(async () => w?.close());

describe("who may see and set salaries", () => {
  it("owner and accountant only: not the principal, a coordinator or a teacher, not even their own", async () => {
    for (const who of [
      w.ctx.principal,
      w.ctx.coordinator,
      w.ctx.teacherA,
      w.ctx.teacherB,
    ]) {
      await expect(listSalaries(db(), who)).rejects.toThrow(AccessDeniedError);
      await expect(getStaffSalary(db(), who, driver)).rejects.toThrow(
        AccessDeniedError,
      );
      await expect(getStaffSalary(db(), who, w.ids.staffA!)).rejects.toThrow(
        AccessDeniedError,
      );
      await expect(saveSalarySetup(db(), who, setup())).rejects.toThrow(
        AccessDeniedError,
      );
    }
    await expect(listSalaries(db(), w.ctx.accountant)).resolves.not.toEqual([]);
    await expect(listSalaries(db(), w.ctx.owner)).resolves.not.toEqual([]);
  });

  it("the principal sees salaries once the owner grants it, and still cannot set one", async () => {
    const granted: AccessContext = {
      ...w.ctx.principal,
      permissions: new Set([...w.ctx.principal.permissions, "salary.read"]),
    };
    expect((await listSalaries(db(), granted)).length).toBeGreaterThan(0);
    await expect(saveSalarySetup(db(), granted, setup())).rejects.toThrow(
      AccessDeniedError,
    );
  });

  it("only in the person's branches and institute", async () => {
    const south: AccessContext = {
      ...w.ctx.accountant,
      branchScope: { kind: "limited", branchIds: new Set([w.ids.south!]) },
    };
    expect(await listSalaries(db(), south)).toEqual([]);
    for (const who of [south, w.ctx.ownerBeta]) {
      expect(await getStaffSalary(db(), who, driver)).toBeNull();
      await expect(saveSalarySetup(db(), who, setup())).rejects.toThrow(
        reason("not_found"),
      );
    }
  });

  it("nobody sets their own salary; the owner sets anyone's", async () => {
    const own = setup({ staffId: accountantStaff });
    await expect(saveSalarySetup(db(), w.ctx.accountant, own)).rejects.toThrow(
      reason("own"),
    );
    expect(
      (await getStaffSalary(db(), w.ctx.accountant, accountantStaff))!
        .canChange,
    ).toBe(false);
    await expect(
      saveSalarySetup(db(), w.ctx.owner, own),
    ).resolves.toMatchObject({ status: "saved" });
  });

  it("an existing accountant role gets the two permissions from the migration, no other role does", async () => {
    const rows = await w.sql<{ role: string; keys: string }>(
      `select r.key as role, string_agg(p.key, ',' order by p.key) as keys from roles r
       join role_permissions rp on rp.role_id = r.id join permissions p on p.id = rp.permission_id
       where r.tenant_id = $1 and p.key like 'salary.%' group by r.key order by r.key`,
      [w.ids.alpha],
    );
    expect(rows).toEqual([
      { role: "accountant", keys: "salary.manage,salary.read" },
      { role: "owner", keys: "salary.manage,salary.read" },
    ]);
  });
});

describe("a salary and its history", () => {
  it("works for a staff member without a sign-in, in whole paise", async () => {
    const before = await listSalaries(db(), w.ctx.accountant);
    expect(before.find((r) => r.staffId === driver)).toMatchObject({
      name: "Test Driver",
      current: null,
    });
    expect(
      await saveSalarySetup(db(), w.ctx.accountant, setup()),
    ).toMatchObject({ status: "saved" });
    const row = (await listSalaries(db(), w.ctx.accountant)).find(
      (r) => r.staffId === driver,
    )!;
    expect(row.current).toMatchObject({
      from: month,
      monthlyPaise: 12_345_50,
      allowancesPaise: 1_000_00,
      deductionsPaise: 345_50,
      netPaise: 13_000_00,
      payDay: 7,
    });
    // The same again writes nothing.
    expect(
      await saveSalarySetup(db(), w.ctx.accountant, setup()),
    ).toMatchObject({ status: "same" });
  });

  it("a raise and a correction are new rows; the old ones stay", async () => {
    await saveSalarySetup(
      db(),
      w.ctx.accountant,
      setup({ from: later(2), monthly: "15000" }),
    );
    await saveSalarySetup(
      db(),
      w.ctx.accountant,
      setup({ monthly: "12000", items: [] }),
    );
    const person = (await getStaffSalary(db(), w.ctx.accountant, driver))!;
    expect(
      person.history.map((x) => [x.from, x.revision, x.state, x.monthlyPaise]),
    ).toEqual([
      [later(2), 1, "next", 15_000_00],
      [month, 2, "current", 12_000_00],
      [month, 1, "corrected", 12_345_50],
    ]);
    const row = (await listSalaries(db(), w.ctx.owner)).find(
      (r) => r.staffId === driver,
    )!;
    expect(row).toMatchObject({
      current: { netPaise: 12_000_00 },
      nextFrom: later(2),
    });
  });

  it("the database refuses to change or delete one", async () => {
    for (const statement of [
      "update salary_setups set monthly_paise = 1",
      "delete from salary_setups",
      "update salary_setup_items set amount_paise = 1",
      "delete from salary_setup_items",
    ])
      await expect(w.sql(statement), statement).rejects.toThrow(/history/);
  });

  it("two people saving at once make two numbered rows, never an error", async () => {
    const { id: staffId } = await createStaff(db(), w.ctx.owner, {
      fullName: "Test Cook",
      homeBranchId: w.ids.north!,
      employmentStatus: "active",
    });
    await Promise.all(
      ["10000", "11000", "12000"].map((monthly) =>
        saveSalarySetup(
          db(),
          w.ctx.accountant,
          setup({ staffId, monthly, items: [] }),
        ),
      ),
    );
    const person = await getStaffSalary(db(), w.ctx.owner, staffId);
    expect(person!.history.map((x) => x.revision)).toEqual([3, 2, 1]);
  });

  it("refuses what makes no sense", async () => {
    const save = (more: Partial<SalarySetupInput>) =>
      saveSalarySetup(db(), w.ctx.accountant, setup(more));
    await expect(
      save({
        items: [{ kind: "deduction", name: "Too much", amount: "99999" }],
      }),
    ).rejects.toThrow(reason("deductions_too_high"));
    await expect(save({ from: later(13) })).rejects.toThrow(
      reason("too_far_ahead"),
    );
    for (const wrong of [
      { monthly: "0" },
      { monthly: "-5" },
      { monthly: "1.234" },
      { payDay: "29" },
      { from: "2026-13" },
      { items: [{ kind: "allowance" as const, name: " ", amount: "5" }] },
    ])
      await expect(save(wrong), JSON.stringify(wrong)).rejects.not.toThrow(
        SalaryError,
      );
    const { id: staffId } = await createStaff(db(), w.ctx.owner, {
      fullName: "Test Archived",
      homeBranchId: w.ids.north!,
      employmentStatus: "active",
      joinedOn: shiftDay(w.today, -10),
    });
    await archiveStaff(db(), w.ctx.owner, staffId);
    await expect(save({ staffId })).rejects.toThrow(reason("archived"));
  });
});

it("the activity log says what changed and from when, never an amount", async () => {
  const logs = await w.sql<{ new_values: Record<string, unknown> }>(
    "select new_values, previous_values, reason from audit_logs where action = 'salary.setup_saved' and resource_id = $1 order by created_at",
    [driver],
  );
  expect(logs.map((l) => l.new_values.fields)).toEqual([
    ["monthlyAmount", "payDay", "allowances", "deductions"],
    ["monthlyAmount"],
    ["monthlyAmount", "allowances", "deductions"],
  ]);
  expect(JSON.stringify(logs)).not.toMatch(
    /1234550|12345|1200000|1500000|100000|34550|Provident|Travel/,
  );
});
