import { describe, expect, it } from "vitest";
import {
  daysBetween,
  isIsoDate,
  suggestAcademicYear,
  todayInTimezone,
} from "@/modules/academics-school/format";

describe("isIsoDate", () => {
  it("accepts real calendar dates", () => {
    expect(isIsoDate("2026-04-01")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true); // leap year
  });
  it("rejects impossible or badly formatted dates", () => {
    for (const bad of [
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-04-31",
      "2026-4-1",
      "01-04-2026",
      "2026-04-01T00:00:00Z",
      "",
    ]) {
      expect(isIsoDate(bad), bad).toBe(false);
    }
  });
});

describe("daysBetween", () => {
  it("counts whole days, across a leap day too", () => {
    expect(daysBetween("2026-04-01", "2026-04-02")).toBe(1);
    expect(daysBetween("2027-04-01", "2027-03-31")).toBe(-1);
    expect(daysBetween("2027-04-01", "2028-04-01")).toBe(366);
  });
});

describe("suggestAcademicYear", () => {
  it("defaults to an April start: 2026-27 runs 1 April to 31 March", () => {
    expect(suggestAcademicYear(2026)).toEqual({
      name: "2026-27",
      startsOn: "2026-04-01",
      endsOn: "2027-03-31",
    });
  });
  it("handles the century turn in the name", () => {
    expect(suggestAcademicYear(2099).name).toBe("2099-00");
  });
  it("gives a calendar year for a January start", () => {
    expect(suggestAcademicYear(2027, 1)).toEqual({
      name: "2027",
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
    });
  });
  it("ends on the right day for a June or a leap-year February start", () => {
    expect(suggestAcademicYear(2026, 6).endsOn).toBe("2027-05-31");
    expect(suggestAcademicYear(2027, 3).endsOn).toBe("2028-02-29");
  });
  it("rejects a year or month that cannot be right", () => {
    expect(() => suggestAcademicYear(1999)).toThrow(RangeError);
    expect(() => suggestAcademicYear(2026.5)).toThrow(RangeError);
    expect(() => suggestAcademicYear(2026, 0)).toThrow(RangeError);
    expect(() => suggestAcademicYear(2026, 13)).toThrow(RangeError);
  });
  it("never suggests a year longer than the database allows", () => {
    for (let month = 1; month <= 12; month++) {
      const year = suggestAcademicYear(2026, month);
      expect(daysBetween(year.startsOn, year.endsOn)).toBeLessThanOrEqual(400);
    }
  });
});

describe("todayInTimezone", () => {
  it("uses the institute's own time zone, not the server's", () => {
    // 19:00 UTC on 31 March is already 1 April in India (UTC+5:30).
    const instant = new Date("2027-03-31T19:00:00Z");
    expect(todayInTimezone(instant, "Asia/Kolkata")).toBe("2027-04-01");
    expect(todayInTimezone(instant, "UTC")).toBe("2027-03-31");
    expect(todayInTimezone(instant, "America/Los_Angeles")).toBe("2027-03-31");
  });
  it("falls back to UTC for an unknown zone instead of failing", () => {
    expect(todayInTimezone(new Date("2027-03-31T19:00:00Z"), "Not/AZone")).toBe(
      "2027-03-31",
    );
  });
});
