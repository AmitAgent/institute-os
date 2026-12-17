import { describe, expect, it } from "vitest";
import {
  concessionLines,
  parsePercent,
  type ConcessionRule,
} from "@/modules/finance/concessions";

const rule = (r: Partial<ConcessionRule>): ConcessionRule => ({
  id: "c1",
  feeHeadId: "h1",
  typeName: "Sibling",
  basis: "percent",
  percentBp: null,
  amountPaise: null,
  ...r,
});

describe("concession lines", () => {
  it("takes a percentage, rounding down to the paisa", () => {
    expect(
      concessionLines(
        [{ feeHeadId: "h1", amountPaise: 100001 }],
        [rule({ percentBp: 1000 })],
      ),
    ).toEqual([
      {
        concessionId: "c1",
        feeHeadId: "h1",
        description: "Concession: Sibling",
        amountPaise: -10000,
      },
    ]);
  });

  it("never takes a head below zero, applying concessions in order", () => {
    const lines = concessionLines(
      [{ feeHeadId: "h1", amountPaise: 100000 }],
      [
        rule({ id: "a", percentBp: 6000 }),
        rule({ id: "b", percentBp: 6000 }),
        rule({ id: "c", basis: "fixed", amountPaise: 500 }),
      ],
    );
    expect(lines.map((l) => [l.concessionId, l.amountPaise])).toEqual([
      ["a", -60000],
      ["b", -40000],
    ]);
  });

  it("leaves other heads alone and caps a fixed amount at the charge", () => {
    expect(
      concessionLines(
        [
          { feeHeadId: "h1", amountPaise: 3000 },
          { feeHeadId: "h2", amountPaise: 9000 },
        ],
        [rule({ basis: "fixed", amountPaise: 5000 })],
      ).map((l) => [l.feeHeadId, l.amountPaise]),
    ).toEqual([["h1", -3000]]);
  });
});

describe("parsePercent", () => {
  it("reads percentages as basis points", () => {
    expect(parsePercent("10")).toBe(1000);
    expect(parsePercent("12.5")).toBe(1250);
    expect(parsePercent("0.01%")).toBe(1);
    expect(parsePercent("100")).toBe(10000);
    expect(parsePercent("100.01")).toBeNull();
    expect(parsePercent("0")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
    expect(parsePercent("1.234")).toBeNull();
  });
});
