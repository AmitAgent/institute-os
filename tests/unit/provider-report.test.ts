import { describe, expect, it } from "vitest";
import { splitByShare } from "@/modules/super-admin/approvals";
import {
  lastMonths,
  monthReport,
  sumRows,
  type Entry,
} from "@/modules/super-admin/reports";

const entry = (
  slug: string | null,
  month: string,
  kind: Entry["kind"],
  amountPaise: number,
): Entry => ({ slug, month, kind, amountPaise });

describe("income and cost by month (Phases 83 and 89)", () => {
  const entries = [
    entry("b", "2027-03", "maintenance", 200_000),
    entry("b", "2027-03", "expense", 40_000),
    entry("a", "2027-03", "setup", 400_000),
    entry("a", "2027-03", "expense", 60_000),
    entry(null, "2027-03", "expense", 150_000),
    entry("a", "2027-04", "maintenance", 600_000),
    entry("a", "2026-03", "maintenance", 111_100),
  ];

  it("counts money in the month it moved, per institute, shared costs last", () => {
    const rows = monthReport(entries, "2027-03");
    expect(rows.map((r) => [r.slug, r.result])).toEqual([
      ["a", 340_000],
      ["b", 160_000],
      [null, -150_000],
    ]);
    expect(sumRows(rows)).toEqual({
      maintenance: 200_000,
      setup: 400_000,
      expense: 250_000,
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

describe("sharing by ownership (Phase 90)", () => {
  it("never loses or makes a paisa, for a profit and for a loss", () => {
    const half = [
      { id: "a", shareBps: 5000 },
      { id: "b", shareBps: 5000 },
    ];
    const thirds = [
      { id: "a", shareBps: 3334 },
      { id: "b", shareBps: 3333 },
      { id: "c", shareBps: 3333 },
    ];
    expect([...splitByShare(101, half).values()]).toEqual([51, 50]);
    expect([...splitByShare(-101, half).values()]).toEqual([-51, -50]);
    for (const partners of [half, thirds])
      for (const amount of [1, 2, 99_999, -1, -99_999])
        expect(
          [...splitByShare(amount, partners).values()].reduce(
            (a, b) => a + b,
            0,
          ),
        ).toBe(amount);
  });
});
