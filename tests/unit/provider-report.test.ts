import { describe, expect, it } from "vitest";
import {
  lastMonths,
  monthReport,
  sumRows,
  type Entry,
} from "@/modules/super-admin/reports";

const entry = (
  slug: string | null,
  day: string,
  kind: Entry["kind"],
  amountPaise: number,
): Entry => ({ slug, day, kind, amountPaise });

describe("income and cost by month (Phase 83)", () => {
  const entries = [
    entry("b", "2027-03-31", "recharge", 200_000),
    entry("b", "2027-03-01", "helper", 40_000),
    entry("a", "2027-03-10", "setup", 400_000),
    entry("a", "2027-03-11", "helper", 60_000),
    entry(null, "2027-03-05", "other", 150_000),
    entry("a", "2027-04-01", "recharge", 600_000),
    entry("a", "2026-03-01", "recharge", 111_100),
  ];

  it("counts money in the month it moved, per institute, shared costs last", () => {
    const rows = monthReport(entries, "2027-03");
    expect(rows.map((r) => [r.slug, r.result])).toEqual([
      ["a", 340_000],
      ["b", 160_000],
      [null, -150_000],
    ]);
    expect(sumRows(rows)).toEqual({
      recharge: 200_000,
      setup: 400_000,
      helper: 100_000,
      other: 150_000,
      result: 350_000,
    });
    expect(monthReport(entries, "2027-05")).toEqual([]);
  });

  it("lists the 12 months back over a new year", () => {
    const months = lastMonths("2027-02");
    expect(months).toHaveLength(12);
    expect(months.slice(0, 3)).toEqual(["2027-02", "2027-01", "2026-12"]);
    expect(months.at(-1)).toBe("2026-03");
  });
});
