import { describe, expect, it } from "vitest";
import {
  MoneyError,
  addPaise,
  formatPaise,
  formatPaiseOnPaper,
  formatPaiseShort,
  isValidAmount,
  paiseToInput,
  parseRupees,
} from "@/modules/finance/money";
import {
  feeStructureSchema,
  feeStructureTermsSchema,
} from "@/modules/finance/validators";
import { describeSchedule } from "@/modules/finance/format";

describe("parseRupees (Phase 15A.1)", () => {
  it.each([
    ["1250", 125000],
    ["1250.5", 125050],
    ["1250.50", 125050],
    ["0.01", 1],
    ["1,250", 125000],
    ["1,25,000", 12500000],
    ["125,000.75", 12500075],
    ["₹ 1,25,000.00", 12500000],
    ["Rs. 99.99", 9999],
    ["INR 10", 1000],
    ["  45  ", 4500],
    ["10000000", 1000000000],
  ])("%s → %i paise", (text, paise) => {
    expect(parseRupees(text)).toBe(paise);
  });

  it.each([
    "",
    "0",
    "0.00",
    "-5",
    "12.345",
    "1.2.3",
    "abc",
    "1e3",
    "12,34",
    "1,2345",
    "10000000.01",
    "99999999999",
    "NaN",
    "Infinity",
  ])("refuses %j", (text) => {
    expect(() => parseRupees(text)).toThrow(MoneyError);
  });

  it("is exact where floats are not (0.1 + 0.2)", () => {
    expect(addPaise(parseRupees("0.10"), parseRupees("0.20"))).toBe(
      parseRupees("0.30"),
    );
  });
});

describe("formatPaise", () => {
  it.each([
    [1, "₹0.01"],
    [100, "₹1"],
    [125050, "₹1,250.50"],
    [12500000, "₹1,25,000"],
    [1000000000, "₹1,00,00,000"],
    [-125050, "-₹1,250.50"],
    [0, "₹0"],
  ])("%i → %s", (paise, text) => {
    expect(formatPaise(paise)).toBe(text);
  });
  it.each([
    [0, "₹0.00"],
    [125000, "₹1,250.00"],
    [125050, "₹1,250.50"],
    [-12500000, "-₹1,25,000.00"],
  ])("on paper: %i → %s", (paise, text) => {
    expect(formatPaiseOnPaper(paise)).toBe(text);
  });
  it("keeps two decimals in fields and files", () => {
    expect(formatPaise(125000, { symbol: false })).toBe("1,250.00");
    expect(paiseToInput(125000)).toBe("1250.00");
  });
  it.each([
    [0, "₹0"],
    [9_999_950, "₹99,999.50"],
    [10_000_000, "₹1 L"],
    [130_671_000, "₹13.07 L"],
    [-130_671_000, "-₹13.07 L"],
    [999_400_000, "₹99.94 L"],
    [999_999_900, "₹1 Cr"],
    [1_200_000_000, "₹1.2 Cr"],
    [123_456_000_000_000, "₹1,23,456 Cr"],
  ])("short: %i → %s", (paise, text) => {
    expect(formatPaiseShort(paise)).toBe(text);
  });
  it("round-trips through the input format", () => {
    for (const paise of [1, 99, 100, 125050, 1000000000]) {
      expect(parseRupees(paiseToInput(paise))).toBe(paise);
    }
  });
  it("is exact for very large safe integers", () => {
    expect(formatPaise(Number.MAX_SAFE_INTEGER, { symbol: false })).toBe(
      "9,00,71,99,25,47,409.91",
    );
  });
  it("refuses non-integers", () => {
    expect(() => formatPaise(1.5)).toThrow(MoneyError);
    expect(() => addPaise(1, 0.5)).toThrow(MoneyError);
    expect(isValidAmount(1.5)).toBe(false);
    expect(isValidAmount(0)).toBe(false);
  });
});

describe("fee structure validation", () => {
  const id = "4b1c3a8e-2f2d-4c3a-9a6e-0d6f1b2c3d4e";
  const base = {
    feeHeadId: id,
    branchProgramId: id,
    name: "Tuition",
    amount: "1,500",
    scheduleKind: "recurring",
    intervalMonths: "1",
  };
  it("turns rupee text into paise and form numbers into numbers", () => {
    const data = feeStructureSchema.parse({
      ...base,
      dueDay: "10",
      classId: "",
    });
    expect(data).toMatchObject({
      amount: 150000,
      intervalMonths: 1,
      dueDay: 10,
    });
    expect(data.classId).toBeUndefined();
  });
  it("supports quarterly, annual and custom rhythms, and one-time fees", () => {
    for (const n of ["3", "12", "5"]) {
      expect(
        feeStructureSchema.safeParse({ ...base, intervalMonths: n }).success,
      ).toBe(true);
    }
    expect(
      feeStructureSchema.safeParse({
        ...base,
        scheduleKind: "one_time",
        intervalMonths: "",
      }).success,
    ).toBe(true);
  });
  it.each([
    [{ amount: "0" }, "amount"],
    [{ amount: "12.345" }, "amount"],
    [{ amount: 1.5 }, "amount"],
    [{ intervalMonths: "" }, "intervalMonths"],
    [{ intervalMonths: "0" }, "intervalMonths"],
    [{ intervalMonths: "25" }, "intervalMonths"],
    [{ scheduleKind: "one_time" }, "intervalMonths"],
    [{ scheduleKind: "weekly" }, "scheduleKind"],
    [{ dueDay: "31" }, "dueDay"],
    [{ classId: id, courseId: id }, "classId"],
    [{ branchProgramId: "x" }, "branchProgramId"],
  ])("refuses %o", (change, field) => {
    const result = feeStructureSchema.safeParse({ ...base, ...change });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path[0])).toContain(field);
  });
  it("terms cannot change the head or the target", () => {
    const keys = Object.keys(
      feeStructureTermsSchema.parse({ ...base, feeHeadId: id }),
    );
    expect(keys).not.toContain("feeHeadId");
    expect(keys).not.toContain("branchProgramId");
  });
});

describe("schedule text", () => {
  it("reads the interval from data, never assuming monthly", () => {
    expect(describeSchedule("recurring", 1, null)).toBe("Every month");
    expect(describeSchedule("recurring", 3, 10)).toBe(
      "Every 3 months · due on day 10",
    );
    expect(describeSchedule("one_time", null, null)).toBe("One time");
  });
});
