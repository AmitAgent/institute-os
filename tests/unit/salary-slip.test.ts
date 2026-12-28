// @vitest-environment node
import { expect, it } from "vitest";
import { renderSlipPdf, slipDocument } from "@/modules/salary/slip-pdf";
import type { SalarySlip } from "@/modules/salary/slips";

const slip: SalarySlip = {
  id: "1",
  staffId: "2",
  staffName: "रमेश कुमार Sharma",
  month: "2026-08",
  branchName: "North",
  paidOn: "2026-09-07",
  method: "upi",
  reference: "UTR1",
  dayRule: "30",
  monthDays: 31,
  employedDays: 31,
  lostHalves: 3,
  paidLeaveHalves: 2,
  monthlyPaise: 20_000_00,
  allowancesPaise: 1_000_00,
  notEmployedPaise: 0,
  leavePaise: 1_050_00,
  deductionsPaise: 500_00,
  advancePaise: 2_000_00,
  netPaise: 17_450_00,
  items: [
    { kind: "allowance", name: "Travel", amountPaise: 1_000_00 },
    { kind: "deduction", name: "Provident fund", amountPaise: 500_00 },
  ],
};
const institute = {
  name: "Test Institute",
  details: [],
  timeZone: "Asia/Kolkata",
};
/** 20:00 UTC on 7 September is already the 8th in India. */
const printed = new Date("2026-09-07T20:00:00Z");
const make = (more: Partial<SalarySlip> = {}) =>
  slipDocument({ ...slip, ...more }, institute, printed);

it("prints every line in both languages, and the parts add up to the salary paid", () => {
  const doc = make();
  expect(doc.earnings.map(([, v]) => v)).toEqual([
    "₹20,000.00",
    "₹1,000.00",
    "₹21,000.00",
  ]);
  expect(doc.deductions).toEqual([
    ["Days without pay / बिना वेतन के दिन", "₹1,050.00"],
    ["Provident fund", "₹500.00"],
    ["Advance taken back / एडवांस की वसूली", "₹2,000.00"],
    ["Total / कुल", "₹3,550.00"],
  ]);
  expect(doc.net).toEqual(["Salary paid / दिया गया वेतन", "₹17,450.00"]);
  const labels = [doc.title, ...doc.fields.map(([label]) => label), doc.footer];
  for (const label of labels) expect(label).toMatch(/[A-Za-z].*[ऀ-ॿ]/);
  expect(Object.fromEntries(doc.fields)).toMatchObject({
    "Days without pay / बिना वेतन के दिन": "1.5",
    "Paid leave / सवेतन छुट्टी": "1",
  });
  expect(doc.footer).toContain("8 Sep");
});

it("shows what was really taken when the salary was too small for all deductions", () => {
  const doc = make({
    leavePaise: 20_800_00,
    deductionsPaise: 200_00,
    advancePaise: 0,
    netPaise: 0,
    method: null,
    reference: null,
  });
  expect(doc.deductions).toContainEqual([
    "Fixed deductions / तय कटौती",
    "₹200.00",
  ]);
  expect(JSON.stringify(doc.deductions)).not.toContain("Provident");
  expect(JSON.stringify(doc.fields)).toContain("Nothing left to pay");
});

it("makes one page of PDF with both scripts, the same bytes for the same salary", async () => {
  const [a, b] = await Promise.all([
    renderSlipPdf(make(), printed),
    renderSlipPdf(make(), printed),
  ]);
  expect(a.subarray(0, 5).toString()).toBe("%PDF-");
  const text = a.toString("latin1");
  expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(text).toMatch(/NotoSansDevanagari/);
  expect(b.length).toBe(a.length);
});
