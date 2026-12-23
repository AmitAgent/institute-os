import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  judge,
  mistakePattern,
  normaliseAnswer,
  parseRating,
  practiceResult,
  ratingRequest,
} from "@/modules/education/insights-rules";

vi.mock("server-only", () => ({}));

/** Phase 63 (ADR-0068): the rules behind understanding evidence, and where insights may never appear. */
const at = (n: number) => new Date(Date.UTC(2026, 11, n));
const item = (
  id: string,
  result: "understood" | "partly" | "not_yet",
  day: number,
) => ({
  id,
  result,
  recordedAt: at(day),
});

describe("practice evidence", () => {
  it("comes from the checked closed answers only", () => {
    expect(practiceResult({ understood: 0, notYet: 0 })).toBeNull();
    expect(practiceResult({ understood: 3, notYet: 0 })).toBe("understood");
    expect(practiceResult({ understood: 0, notYet: 2 })).toBe("not_yet");
    expect(practiceResult({ understood: 1, notYet: 2 })).toBe("partly");
  });
});

describe("judging the evidence on one concept", () => {
  it("draws no conclusion below the minimum", () => {
    const j = judge([item("a", "not_yet", 1), item("b", "not_yet", 2)], 3);
    expect(j.state).toBe("not_enough");
    expect(j.total).toBe(2);
  });

  it("looks at the latest pieces only, and shows them as the reason", () => {
    const items = [
      item("old1", "not_yet", 1),
      item("old2", "not_yet", 2),
      item("new1", "understood", 5),
      item("new2", "understood", 6),
    ];
    const j = judge(items, 2);
    expect(j.state).toBe("understood");
    expect(j.basis.map((b) => b.id)).toEqual(["new2", "new1"]);
    expect(judge(items, 4).state).toBe("mixed");
    expect(
      judge(
        [
          item("x", "partly", 1),
          item("y", "not_yet", 2),
          item("z", "understood", 3),
        ],
        3,
      ).state,
    ).toBe("may_need_help");
  });
});

describe("common mistakes", () => {
  it("compare answers without case, spaces or a final full stop, and name no child", () => {
    expect(normaliseAnswer("  Two  Thirds. ")).toBe("two thirds");
    expect(normaliseAnswer("आधा।")).toBe("आधा");
    expect(
      mistakePattern({
        children: 3,
        answer: "2/3",
        prompt: "Which equals 1/2?",
      }),
    ).toBe("3 children answered “2/3” to “Which equals 1/2?”.");
  });
});

describe("AI rating suggestions", () => {
  it("send only the concept, question, expected answer, rubric and the answer", () => {
    const r = ratingRequest({
      conceptTitle: "Equivalent fractions",
      prompt: "Why is 2/4 = 1/2?",
      expected: "Same amount",
      rubric: "",
      answer: "[student] says both are half",
    });
    expect(r.prompt).toContain("Equivalent fractions");
    expect(r.prompt).not.toContain("Rubric");
    expect(r.system).toMatch(/Never guess anything about the student/);
  });

  it("accept only the three ratings and clean the reason", () => {
    expect(
      parseRating('{"rating":"partly","reason":"Half <b>right</b>"}'),
    ).toEqual({ rating: "partly", reason: "Half bright/b" });
    expect(parseRating('{"rating":"excellent"}')).toBeNull();
    expect(parseRating("no json")).toBeNull();
  });
});

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });

describe("insights stay with staff", () => {
  it("no student or parent page or portal module reads insights", () => {
    const offending: string[] = [];
    for (const dir of [
      "src/app/(student)",
      "src/app/(parent)",
      "src/modules/student-portal",
      "src/modules/parent-portal",
    ])
      for (const file of files(dir).filter((f) => /\.tsx?$/.test(f))) {
        const source = readFileSync(file, "utf8");
        if (
          /education\/insights|assessmentEvidence|assessment_evidence|learningRecommendations|learning_recommendations|misconception|teacherObservations|teacher_observations|ratingSuggestions/.test(
            source,
          )
        )
          offending.push(file);
      }
    expect(offending).toEqual([]);
  });
});
