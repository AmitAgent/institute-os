import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  monthNumber,
  monthOf,
  mySlip,
  mySlips,
  officeSlip,
  paySalary,
  saveSalarySetup,
  voidSalary,
} from "@/modules/salary";
import { slipFileAfterAccessCheck } from "@/modules/salary/slip-pdf";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Who may read which salary slip (ADR-0109), on a real database. */
let w: EducationWorld;
let slipA: string;
let slipB: string;
const db = () => w.handle.db;

beforeAll(async () => {
  w = await educationWorld("salaryslip");
  const month = monthOf(monthNumber(w.today.slice(0, 7)) - 1);
  const paid = async (staffId: string) => {
    await saveSalarySetup(db(), w.ctx.owner, {
      staffId,
      from: month,
      monthly: "31000",
      payDay: "7",
      items: [{ kind: "allowance", name: "Travel", amount: "500" }],
    });
    const result = await paySalary(db(), w.ctx.accountant, {
      staffId,
      month,
      seenPaise: 31_500_00,
      method: "cash",
      reference: "",
      paidOn: w.today,
    });
    return result.id!;
  };
  slipA = await paid(w.ids.staffA!);
  slipB = await paid(w.ids.staffB!);
});
afterAll(async () => w?.close());

describe("my salary slips", () => {
  it("a teacher finds their own slip and nobody else's", async () => {
    expect((await mySlips(db(), w.ctx.teacherA))!.map((x) => x.id)).toEqual([
      slipA,
    ]);
    expect(await mySlip(db(), w.ctx.teacherA, slipA)).toMatchObject({
      staffId: w.ids.staffA,
      netPaise: 31_500_00,
      items: [{ name: "Travel" }],
    });
    expect(await mySlip(db(), w.ctx.teacherA, slipB)).toBeNull();
    expect(await mySlip(db(), w.ctx.teacherB, slipA)).toBeNull();
    expect(await mySlip(db(), w.ctx.teacherA, "not-an-id")).toBeNull();
  });

  it("nor through the office's door", async () => {
    for (const who of [w.ctx.teacherA, w.ctx.principal, w.ctx.coordinator])
      await expect(officeSlip(db(), who, slipA)).rejects.toThrow(
        AccessDeniedError,
      );
  });

  it("the owner's own list is empty too: it is only for the linked staff record", async () => {
    expect((await mySlips(db(), w.ctx.owner)) ?? []).toEqual([]);
    expect(await mySlip(db(), w.ctx.owner, slipA)).toBeNull();
    // The same sign-in in another institute.
    expect(
      await mySlip(
        db(),
        { ...w.ctx.teacherA, tenantId: w.ctx.ownerBeta.tenantId },
        slipA,
      ),
    ).toBeNull();
  });
});

it("the office reads slips of its branches only", async () => {
  expect(await officeSlip(db(), w.ctx.accountant, slipA)).toMatchObject({
    id: slipA,
  });
  const south: AccessContext = {
    ...w.ctx.accountant,
    branchScope: { kind: "limited", branchIds: new Set([w.ids.south!]) },
  };
  expect(await officeSlip(db(), south, slipA)).toBeNull();
  expect(await officeSlip(db(), w.ctx.ownerBeta, slipA)).toBeNull();
});

it("a download is a PDF and is written down, without an amount", async () => {
  const slip = (await mySlip(db(), w.ctx.teacherA, slipA))!;
  const file = await slipFileAfterAccessCheck(
    db(),
    w.ctx.teacherA,
    slip,
    { name: "Test", details: [], timeZone: "Asia/Kolkata" },
    true,
  );
  expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(file.fileName).toBe(`salary-slip-${slip.month}.pdf`);
  const [log] = await w.sql<{ new_values: unknown }>(
    "select new_values from audit_logs where action = 'salary.slip_downloaded'",
  );
  expect(log!.new_values).toEqual({
    staffId: w.ids.staffA,
    month: slip.month,
    own: true,
  });
});

it("a voided salary has no slip", async () => {
  await voidSalary(db(), w.ctx.accountant, {
    salaryId: slipB,
    reason: "Wrong month",
  });
  expect(await mySlips(db(), w.ctx.teacherB)).toEqual([]);
  expect(await mySlip(db(), w.ctx.teacherB, slipB)).toBeNull();
  expect(await officeSlip(db(), w.ctx.accountant, slipB)).toBeNull();
});
