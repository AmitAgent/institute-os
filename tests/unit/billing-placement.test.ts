import { describe, expect, it } from "vitest";
import { billingPlacement } from "@/modules/finance/billing-placement";

const place = (classId: string, startYear: number, inForce = true) => ({
  classId,
  inForce,
  yearStartsOn: `${startYear}-04-01`,
  yearEndsOn: `${startYear + 1}-03-31`,
});
const classFor = (
  placements: ReturnType<typeof place>[],
  period: string,
): string | undefined => billingPlacement(placements, period)?.classId;

describe("which class a month's fee uses", () => {
  it("April uses the new class when the student was promoted in April", () => {
    expect(classFor([place("5", 2026), place("6", 2027)], "2027-04")).toBe("6");
  });
  it("March keeps the old class, promoted in March or, early, in February", () => {
    expect(classFor([place("5", 2026), place("6", 2027)], "2027-03")).toBe("5");
    expect(
      classFor([place("5", 2026, false), place("6", 2027)], "2027-03"),
    ).toBe("5");
  });
  it("a move within the year still bills the first class of the month", () => {
    expect(classFor([place("5", 2026), place("5b", 2026)], "2026-08")).toBe(
      "5",
    );
    expect(
      classFor([place("5", 2026, false), place("5b", 2026)], "2026-08"),
    ).toBe("5b");
  });
  it("a removed placement does not count, and a first placement for next year works as before", () => {
    expect(classFor([place("5", 2026, false)], "2026-08")).toBeUndefined();
    expect(classFor([place("6", 2027)], "2027-03")).toBe("6");
    expect(classFor([], "2027-03")).toBeUndefined();
  });
});
