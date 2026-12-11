import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MAX_DAILY_DAYS,
  MAX_MONTHS,
  ReportRangeError,
  parseDayRange,
  parseMonthRange,
} from "@/modules/finance";

describe("report ranges (Phase 18B)", () => {
  const today = "2026-12-11";
  it("day ranges default to this month so far and reject bad, reversed or long ranges", () => {
    expect(parseDayRange({}, today)).toEqual({
      from: "2026-12-01",
      to: "2026-12-11",
    });
    expect(parseDayRange({ from: "2026-11-05", to: "" }, today)).toEqual({
      from: "2026-11-05",
      to: "2026-12-11",
    });
    expect(
      parseDayRange({ from: "2024-02-29", to: "2024-02-29" }, today),
    ).toEqual({ from: "2024-02-29", to: "2024-02-29" });
    for (const input of [
      { from: "2026-02-30" },
      { from: "11-12-2026" },
      { to: "2026-13-01" },
      { from: "2026-12-10", to: "2026-12-01" },
      { from: "2026-01-01", to: "2026-12-11" },
    ]) {
      expect(() => parseDayRange(input, today), JSON.stringify(input)).toThrow(
        ReportRangeError,
      );
    }
    expect(
      parseDayRange({ from: "2026-09-10", to: "2026-12-11" }, today),
    ).toBeTruthy();
    expect(MAX_DAILY_DAYS).toBe(93);
  });
  it("month ranges default to the last 12 months and allow at most 24", () => {
    expect(parseMonthRange({}, today)).toEqual({
      from: "2026-01",
      to: "2026-12",
    });
    expect(parseMonthRange({ to: "2026-02" }, today)).toEqual({
      from: "2025-03",
      to: "2026-02",
    });
    for (const input of [
      { from: "2026-13" },
      { from: "2026-00" },
      { from: "2026-12", to: "2026-01" },
      { from: "2024-01", to: "2026-12" },
    ]) {
      expect(() => parseMonthRange(input, today)).toThrow(ReportRangeError);
    }
    expect(parseMonthRange({ from: "2025-01", to: "2026-12" }, today)).toEqual({
      from: "2025-01",
      to: "2026-12",
    });
    expect(MAX_MONTHS).toBe(24);
  });
  it("reports read with fees.read, are never stored, and never log", () => {
    const source = readFileSync("src/modules/finance/reports.ts", "utf8");
    const functions = source.split("export async function ").slice(1);
    expect(functions).toHaveLength(5);
    for (const fn of functions) {
      expect(fn).toMatch(/^[\s\S]{0,400}assertCan\(context, "fees\.read"\)/);
    }
    expect(source).not.toMatch(
      /\.insert\(|\.update\(|\.delete\(|console\.\w+\(/,
    );
  });
});
