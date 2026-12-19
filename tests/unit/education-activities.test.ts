import { describe, expect, it } from "vitest";
import {
  activityText,
  ActivityInputError,
  isConstructiveFeedback,
  keepTraceable,
  parseActivityText,
  questionTypesOf,
  studentContent,
  validateContent,
} from "@/modules/education/activity-content";

/** Phase 61 (ADR-0066): activity content, the authoring format and the student rendering. */
const set = `Text: Find fractions equal to one half.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Hint: Fold a strip in half, then fold again.
Feedback: You may have changed only the top number; multiply top and bottom by the same number.
Sources: 1, 2

Q: 3/6 = ___
A: 1/2
Feedback: Divide the top and bottom by the same number until you cannot any more.

Q: Is 4/8 equal to 1/2?
A: True
Feedback: Check by halving 8: if you get the top number, the fraction is one half.`;

describe("activity authoring format", () => {
  it("reads questions, works out their types, and round-trips", () => {
    const content = parseActivityText("question_set", set);
    expect(questionTypesOf(content)).toEqual([
      "multiple_choice",
      "fill_blank",
      "true_false",
    ]);
    expect(content.questions![0]!.sources).toEqual([1, 2]);
    const again = parseActivityText(
      "question_set",
      activityText("question_set", content, { answers: true }),
    );
    expect(again).toEqual(content);
  });

  it("the student text has no answers, feedback or sources", () => {
    const content = parseActivityText("question_set", set);
    const text = activityText("question_set", content, { answers: false });
    expect(text).toContain("Option: 2/4");
    expect(text).toContain("Hint: Fold a strip");
    expect(text).not.toMatch(/A: |Feedback|Sources|Rubric|Type:/);
    const view = studentContent(content);
    expect(view.questions!.every((q) => !q.answer && !q.feedback)).toBe(true);
  });

  it("refuses “wrong” as feedback, a missing answer, a bad choice and stray lines", () => {
    const bad = (text: string) => () => parseActivityText("question_set", text);
    expect(bad("Q: 1+1?\nA: 2\nFeedback: Wrong!")).toThrow(/mistake/);
    expect(
      bad("Q: 1+1?\nFeedback: Count on from one using your fingers."),
    ).toThrow(/answer or a rubric/);
    expect(
      bad(
        "Q: Pick\nOption: a\nOption: b\nA: c\nFeedback: Read each option again and compare it with the question.",
      ),
    ).toThrow(/one of the options/);
    expect(() => parseActivityText("explanation", "Text: x\nQ: y")).toThrow(
      ActivityInputError,
    );
    expect(
      bad(
        "Q: 2 + 2 = ___\nA: 4\nFeedback: Count on 2 from 2 on a number line.\n<script>",
      ),
    ).toThrow();
  });

  it("each type has its own shape", () => {
    expect(() =>
      parseActivityText("worked_example", "Text: Simplify 6/8\nAnswer: 3/4"),
    ).toThrow(/step/);
    const worked = parseActivityText(
      "worked_example",
      "Text: Simplify 6/8\nStep: Both numbers divide by 2.\nStep: 6 ÷ 2 = 3 and 8 ÷ 2 = 4.\nAnswer: 3/4",
    );
    expect(worked.steps).toHaveLength(2);
    expect(() =>
      parseActivityText(
        "guided_practice",
        "Q: 2/4 = ___\nA: 1/2\nFeedback: Divide top and bottom by two to simplify it.",
      ),
    ).toThrow(/hint/);
    expect(
      parseActivityText(
        "offline_worksheet",
        "Text: Use paper strips.\nMaterial: Paper strips\nQ: Fold into 4. How many parts?\nA: 4\nFeedback: Count every part after unfolding the strip fully.",
      ).materials,
    ).toEqual(["Paper strips"]);
    expect(() => validateContent("visual", { text: "" })).toThrow(
      ActivityInputError,
    );
  });
});

describe("feedback and traceability", () => {
  it("accepts feedback that names a mistake and a next step", () => {
    expect(isConstructiveFeedback("galat")).toBe(false);
    expect(isConstructiveFeedback("Try again")).toBe(false);
    expect(
      isConstructiveFeedback(
        "Top aur bottom dono ko same number se divide karo.",
      ),
    ).toBe(true);
  });

  it("drops items that cite no valid input", () => {
    const content = parseActivityText(
      "explanation",
      "Text: Equal fractions\nPoint: Same amount\nSources: 1\nPoint: Made up\nPoint: Bad source\nSources: 9",
    );
    const { content: kept, dropped } = keepTraceable(content, 2);
    expect(kept.points!.map((p) => p.text)).toEqual(["Same amount"]);
    expect(dropped).toBe(2);
  });
});
