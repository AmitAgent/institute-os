import { describe, expect, it } from "vitest";
import { helperDues, type DuesInput } from "@/modules/super-admin/helper-dues";

const rates = new Map([
  ["a", { joiningPercent: 30, monthlyPaise: 40_000 }],
  ["b", { joiningPercent: 30, monthlyPaise: 50_000 }],
]);
const dues = (
  over: Partial<Omit<DuesInput, "institute">> & {
    institute?: Partial<DuesInput["institute"]>;
  } = {},
) =>
  helperDues({
    today: "2027-06-15",
    links: [{ helperId: "a", fromOn: "2027-01-10", untilOn: null }],
    rates,
    recharges: [],
    paid: [],
    ...over,
    institute: {
      slug: "x",
      kind: "customer",
      setupFeePaise: null,
      setupPaidOn: null,
      trainingDoneOn: null,
      ...over.institute,
    },
  }).map((d) => [d.helperId, d.kind, d.periodStart ?? d.dueOn, d.amountPaise]);
const fee = { setupFeePaise: 400_000, setupPaidOn: "2027-01-12" };

describe("what a helper is owed (Phase 84)", () => {
  it("joining: nothing before the institute pays, half then, half after training", () => {
    expect(dues({ institute: { setupFeePaise: 400_000 } })).toEqual([]);
    expect(dues({ institute: { trainingDoneOn: "2027-01-20" } })).toEqual([]);
    expect(dues({ institute: fee })).toEqual([
      ["a", "joining_fee", "2027-01-12", 60_000],
    ]);
    const trained = { ...fee, trainingDoneOn: "2027-01-20" };
    expect(dues({ institute: trained })).toEqual([
      ["a", "joining_fee", "2027-01-12", 60_000],
      ["a", "joining_training", "2027-01-20", 60_000],
    ]);
    expect(
      dues({
        institute: trained,
        paid: [{ kind: "joining_fee", periodStart: null }],
      }),
    ).toEqual([["a", "joining_training", "2027-01-20", 60_000]]);
  });

  it("the two halves add up to the whole when it is odd", () => {
    const odd = new Map([["a", { joiningPercent: 33, monthlyPaise: 0 }]]);
    const parts = dues({
      rates: odd,
      institute: {
        setupFeePaise: 300_100,
        setupPaidOn: "2027-01-12",
        trainingDoneOn: "2027-01-20",
      },
    });
    expect(parts.map((p) => p[3])).toEqual([49_516, 49_517]);
  });

  it("own and demo institutes earn no joining amount", () => {
    for (const kind of ["own", "demo"] as const)
      expect(dues({ institute: { ...fee, kind } })).toEqual([]);
  });

  it("the joining amount goes to the helper of that day, or the first one after it", () => {
    const links = [
      { helperId: "a", fromOn: "2027-01-10", untilOn: "2027-02-01" },
      { helperId: "b", fromOn: "2027-02-01", untilOn: null },
    ];
    expect(dues({ links, institute: fee })[0]![0]).toBe("a");
    expect(
      dues({
        links: [{ helperId: "b", fromOn: "2027-02-01", untilOn: null }],
        institute: fee,
      }),
    ).toEqual([["b", "joining_fee", "2027-02-01", 60_000]]);
  });

  it("monthly: only finished months of a paid recharge, to the helper on the month's last day", () => {
    const recharges = [{ startsOn: "2027-03-10", months: 6 }];
    expect(dues({ recharges })).toEqual([
      ["a", "monthly", "2027-03-10", 40_000],
      ["a", "monthly", "2027-04-10", 40_000],
      ["a", "monthly", "2027-05-10", 40_000],
    ]);
    // Changed in the second month: the new helper gets that whole month.
    expect(
      dues({
        recharges,
        links: [
          { helperId: "a", fromOn: "2027-01-10", untilOn: "2027-04-20" },
          { helperId: "b", fromOn: "2027-04-20", untilOn: null },
        ],
      }).map((d) => [d[0], d[3]]),
    ).toEqual([
      ["a", 40_000],
      ["b", 50_000],
      ["b", 50_000],
    ]);
    // Support stopped: nothing after that.
    expect(
      dues({
        recharges,
        links: [{ helperId: "a", fromOn: "2027-01-10", untilOn: "2027-04-15" }],
      }),
    ).toHaveLength(1);
  });

  it("a month is never due twice, even if the recharge was recorded again from another day", () => {
    const paid = [{ kind: "monthly" as const, periodStart: "2027-03-10" }];
    expect(
      dues({ recharges: [{ startsOn: "2027-03-12", months: 2 }], paid }),
    ).toEqual([["a", "monthly", "2027-04-12", 40_000]]);
  });

  it("months that start on the 31st stay whole months", () => {
    const starts = (paid: DuesInput["paid"]) =>
      dues({ recharges: [{ startsOn: "2027-01-31", months: 4 }], paid }).map(
        (d) => d[2],
      );
    const all = starts([]);
    expect(all).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    for (const day of all)
      expect(starts([{ kind: "monthly", periodStart: day as string }])).toEqual(
        all.filter((d) => d !== day),
      );
  });

  it("a link corrected on the same day counts for nothing", () => {
    expect(
      dues({
        institute: fee,
        links: [
          { helperId: "b", fromOn: "2027-01-10", untilOn: "2027-01-10" },
          { helperId: "a", fromOn: "2027-01-10", untilOn: null },
        ],
      })[0]![0],
    ).toBe("a");
  });
});
