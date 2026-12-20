import { describe, expect, it } from "vitest";
import type { Question } from "@/modules/education/activity-content";
import {
  allEncouragement,
  checkAnswer,
  encouragement,
  normaliseAnswer,
  ResponseInputError,
  validateResponse,
} from "@/modules/education/practice-check";

const q = (over: Partial<Question>): Question => ({
  type: "fill_blank",
  prompt: "Half of 10 is ___",
  options: [],
  answer: "5",
  rubric: "",
  hint: "",
  feedback: "You may have doubled it. Try dividing 10 by 2.",
  sources: [],
  ...over,
});

describe("answer checking (Phase 62)", () => {
  it("normalises case, spaces, trailing full stops and Devanagari digits", () => {
    expect(normaliseAnswer("  Five  Apples. ")).toBe("five apples");
    expect(normaliseAnswer("५")).toBe("5");
  });

  it("matches numbers, decimals and fractions numerically", () => {
    expect(checkAnswer(q({ answer: "0.5" }), "1/2")).toBe("understood");
    expect(checkAnswer(q({ answer: "5" }), "५")).toBe("understood");
    expect(checkAnswer(q({ answer: "5" }), "6")).toBe("not_yet");
  });

  it("closed questions are not_yet when they differ; a blank answer records nothing", () => {
    const tf = q({ type: "true_false", prompt: "Sky is blue", answer: "True" });
    expect(checkAnswer(tf, "true")).toBe("understood");
    expect(checkAnswer(tf, "False")).toBe("not_yet");
    expect(checkAnswer(tf, "   ")).toBe("unanswered");
  });

  it("a short answer that differs, and open answers, go to the teacher and are never called not right", () => {
    const short = q({ type: "short_answer", answer: "photosynthesis" });
    expect(checkAnswer(short, "Photosynthesis.")).toBe("understood");
    expect(checkAnswer(short, "how plants make food")).toBe(
      "teacher_to_review",
    );
    expect(
      checkAnswer(q({ type: "long_answer", answer: "", rubric: "x" }), "text"),
    ).toBe("teacher_to_review");
    expect(
      checkAnswer(q({ type: "fill_blank", answer: "", rubric: "r" }), "x"),
    ).toBe("teacher_to_review");
  });

  it("refuses a response that is not one of the options or True/False, and too-long text", () => {
    const mc = q({
      type: "multiple_choice",
      prompt: "Pick",
      options: ["red", "blue"],
      answer: "blue",
    });
    expect(validateResponse(mc, " Blue ")).toBe("Blue");
    expect(() => validateResponse(mc, "green")).toThrow(ResponseInputError);
    expect(() =>
      validateResponse(q({ type: "true_false", answer: "True" }), "maybe"),
    ).toThrow(ResponseInputError);
    expect(() => validateResponse(q({}), "x".repeat(1001))).toThrow(
      ResponseInputError,
    );
    expect(() => validateResponse(q({}), "bad\u0000text")).toThrow(
      ResponseInputError,
    );
    expect(validateResponse(q({}), "")).toBe("");
  });
});

describe("encouragement bank (Phase 62)", () => {
  it("picks the same line for the same seed so a retry shows the same words", () => {
    expect(encouragement("understood", "en", "a:1")).toBe(
      encouragement("understood", "en", "a:1"),
    );
    expect(encouragement("finished", "hi", "z")).toMatch(/[\u0900-\u097F]/);
  });

  it("never ranks, scores, compares, hurries or says wrong", () => {
    const banned =
      /\b(rank|ranks|ranked|points?|scores?|streaks?|leaderboard|behind|best|top|fail|failed|wrong|lazy|slow|fast|faster|average|classmates|others|everyone|compare|timer)\b|रैंक|अंक|पीछे|गलत|फेल|सबसे|दूसरों|टाइमर/i;
    const lines = allEncouragement();
    expect(lines.length).toBeGreaterThanOrEqual(30);
    for (const line of lines) expect(line).not.toMatch(banned);
  });
});

describe("practice never uses AI and never writes marks, attendance or fees (Phase 62)", () => {
  it("the practice code imports no AI provider and no finance, marks or attendance writers", async () => {
    const { readFileSync } = await import("node:fs");
    for (const file of [
      "src/modules/education/practice.ts",
      "src/modules/education/practice-check.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(
        /from "\.\/ai"|ai-providers|runEducationModel|TextProvider/,
      );
      expect(source).not.toMatch(
        /modules\/finance|modules\/examinations|schema\.(marks|attendance|lessonProgress|feeAccounts)/,
      );
    }
  });
});
