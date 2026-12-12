import { describe, expect, it } from "vitest";
import {
  evaluate,
  fromHundredths,
  gradeFor,
  percentHundredths,
  toHundredths,
  total,
  type PaperRules,
} from "@/modules/examinations/grading";
import { DEMO_GRADE_SCALE } from "@/modules/examinations/setup";

/**
 * Phase 22A.2 calculation. Expected values are worked out by hand, not with the code under test:
 * e.g. 2/3 = 66.666…% → 66.67; 1/800 = 0.125% → 0.13 (half up).
 */
const demo = (
  maxMarks: string,
  passMarks: string | null = null,
): PaperRules => ({
  maxMarks,
  passMarks,
  passPercent: DEMO_GRADE_SCALE.passPercent,
  bands: DEMO_GRADE_SCALE.bands,
});
const marked = (marks: string) => ({ absent: false, marks });

describe("exam grading", () => {
  it("reads and writes two-decimal numbers exactly", () => {
    expect(toHundredths("45.5")).toBe(4550);
    expect(toHundredths("0.05")).toBe(5);
    expect(toHundredths("100")).toBe(10000);
    expect(fromHundredths(4550)).toBe("45.5");
    expect(fromHundredths(5)).toBe("0.05");
    expect(fromHundredths(3333)).toBe("33.33");
    expect(() => toHundredths("-1")).toThrow();
    expect(() => toHundredths("1.234")).toThrow();
  });

  it("rounds percentages half up to two decimals", () => {
    expect(percentHundredths(200, 300)).toBe(6667); // 2/3
    expect(percentHundredths(100, 300)).toBe(3333); // 1/3
    expect(percentHundredths(100, 80000)).toBe(13); // 1/800 = 0.125%
    expect(percentHundredths(4550, 5000)).toBe(9100);
    expect(percentHundredths(0, 8000)).toBe(0);
  });

  it("takes the grade of the highest band reached, boundaries included", () => {
    const bands = DEMO_GRADE_SCALE.bands;
    expect(gradeFor(10000, bands)).toBe("A1");
    expect(gradeFor(9100, bands)).toBe("A1");
    expect(gradeFor(9099, bands)).toBe("A2");
    expect(gradeFor(3300, bands)).toBe("D");
    expect(gradeFor(3299, bands)).toBe("E");
    expect(gradeFor(0, bands)).toBe("E");
    expect(() => gradeFor(500, [{ minPercent: "10", grade: "X" }])).toThrow();
  });

  it("evaluates marks against the scale or the paper's own pass marks", () => {
    expect(evaluate(marked("45.5"), demo("50"))).toEqual({
      state: "marked",
      marks: "45.5",
      percent: "91",
      grade: "A1",
      passed: true,
    });
    expect(evaluate(marked("45"), demo("50"))).toMatchObject({
      percent: "90",
      grade: "A2",
      passed: true,
    });
    expect(evaluate(marked("33"), demo("100"))).toMatchObject({
      percent: "33",
      grade: "D",
      passed: true,
    });
    expect(evaluate(marked("32.99"), demo("100"))).toMatchObject({
      percent: "32.99",
      grade: "E",
      passed: false,
    });
    expect(evaluate(marked("2"), demo("3"))).toMatchObject({
      percent: "66.67",
      grade: "B2",
    });
    // 27/80 = 33.75%: passes on the scale, fails the paper's own 30 marks; 30/80 = 37.5% passes it.
    expect(evaluate(marked("27"), demo("80"))).toMatchObject({
      percent: "33.75",
      passed: true,
    });
    expect(evaluate(marked("27"), demo("80", "30"))).toMatchObject({
      passed: false,
    });
    expect(evaluate(marked("30"), demo("80", "30"))).toMatchObject({
      percent: "37.5",
      passed: true,
    });
  });

  it("keeps absent apart from zero, and empty apart from both", () => {
    expect(evaluate({ absent: true, marks: null }, demo("50"))).toEqual({
      state: "absent",
      grade: "AB",
      passed: false,
    });
    expect(evaluate(marked("0"), demo("50"))).toEqual({
      state: "marked",
      marks: "0",
      percent: "0",
      grade: "E",
      passed: false,
    });
    expect(evaluate(null, demo("50"))).toEqual({ state: "not_entered" });
    expect(evaluate({ absent: false, marks: "" }, demo("50"))).toEqual({
      state: "not_entered",
    });
  });

  it("totals count an absence as zero out of the maximum and skip papers not entered", () => {
    expect(
      total([
        { mark: marked("40"), maxMarks: "50" },
        { mark: { absent: true, marks: null }, maxMarks: "50" },
        { mark: null, maxMarks: "100" },
      ]),
    ).toEqual({ obtained: "40", maximum: "100", percent: "40", counted: 2 });
    expect(total([])).toEqual({
      obtained: "0",
      maximum: "0",
      percent: null,
      counted: 0,
    });
  });
});
