import { describe, expect, it, vi } from "vitest";
import {
  daysIn,
  MIN_GROUP,
  perWeek,
  share,
  summariseFeedback,
} from "@/modules/education/impact-rules";

vi.mock("server-only", () => ({}));

/** Phase 65 (ADR-0070): the impact pilot's rules: small samples and small groups are never shown. */
describe("impact measures", () => {
  it("a share needs enough data; below the minimum it says so instead of a number", () => {
    expect(share(0, 0)).toEqual({
      value: null,
      sampleSize: 0,
      missingReason: "no_data",
    });
    expect(share(3, 4)).toEqual({
      value: null,
      sampleSize: 4,
      missingReason: "too_few",
    });
    expect(share(4, 5)).toEqual({ value: 80, sampleSize: 5 });
    expect(share(1, 3 * 3)).toEqual({ value: 11.11, sampleSize: 9 });
  });

  it("counts per week over the window", () => {
    expect(daysIn("2026-12-01", "2026-12-28")).toBe(28);
    expect(perWeek(8, 28)).toEqual({ value: 2, sampleSize: 8 });
    expect(perWeek(0, 28)).toEqual({ value: 0, sampleSize: 0 });
  });
});

describe("anonymous feedback", () => {
  const row = (
    groupKey: string,
    answers: number[],
    comment: string | null = null,
  ) => ({
    groupKey,
    answers,
    comment,
  });

  it("hides every group under the minimum, with its comments, and the overall unless enough are shown", () => {
    expect(MIN_GROUP).toBe(5);
    const big = Array.from({ length: 5 }, (_, i) =>
      row(
        "section:a",
        [i + 1, 3],
        i === 0 ? "Zebra comment" : i === 1 ? "Apple comment" : null,
      ),
    );
    const small = [row("section:b", [1, 1], "Only me in this class")];
    const result = summariseFeedback([...small, ...big], 2);
    expect(result.groups).toEqual([
      {
        groupKey: "section:a",
        responses: 5,
        means: [3, 3],
        comments: ["Apple comment", "Zebra comment"],
      },
      { groupKey: "section:b", responses: 1, means: null, comments: [] },
    ]);
    expect(result.overall).toEqual({ responses: 5, means: [3, 3] });
    expect(result.hiddenResponses).toBe(1);
    expect(JSON.stringify(result)).not.toContain("Only me");
  });

  it("shows nothing overall when every group is small, even if the total is large", () => {
    const rows = ["a", "b", "c"].flatMap((g) =>
      Array.from({ length: 4 }, () => row(`section:${g}`, [5])),
    );
    const result = summariseFeedback(rows, 1);
    expect(result.overall).toBeNull();
    expect(result.hiddenResponses).toBe(12);
    expect(result.groups.every((g) => g.means === null)).toBe(true);
  });
});
