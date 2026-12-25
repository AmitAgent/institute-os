// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  activityText,
  parseActivityText,
  studentContent,
} from "@/modules/education/activity-content";
import {
  renderWorksheetPdf,
  worksheetBlocks,
} from "@/modules/education/activity-pdf";
import { PICTURE_SAMPLES } from "@/modules/education/picture-samples";
import {
  parsePicture,
  pictureList,
  pictureWords,
} from "@/modules/education/pictures";
import { checkAnswer } from "@/modules/education/practice-check";

vi.mock("server-only", () => ({}));

describe("picture words (ADR-0098)", () => {
  it("reads counts, plurals, colours and sizes", () => {
    expect(pictureList("3 apples")).toHaveLength(3);
    expect(pictureList("2 mangoes, 1 small red star")).toHaveLength(3);
    expect(parsePicture("leaves")![0]!.name).toBe("leaf");
    const [small, big] = parsePicture("small fish, big fish")!;
    expect(small!.scale).toBeLessThan(big!.scale);
    expect(parsePicture("blue ball")![0]!.color).not.toBe(
      parsePicture("red ball")![0]!.color,
    );
  });

  it("refuses unknown words, zero and more than a child can count", () => {
    for (const bad of [
      "",
      "dragon",
      "0 apples",
      "21 apples",
      "constructor",
      "constructor apple",
      "apple,",
    ])
      expect(parsePicture(bad), bad).toBeNull();
  });
});

describe("picture questions", () => {
  it("a picture belongs to the question or to the option above it", () => {
    const [q] = parseActivityText(
      "question_set",
      "Q: Which?\nPicture: sun\nOption: One\nOption: Two\nPicture: 2 cats\nOption: None\nA: Two\nFeedback: Count the cats again, one at a time.",
    ).questions!;
    expect(q!.picture).toBe("sun");
    expect(q!.optionPictures).toEqual(["", "2 cats", ""]);
  });

  it("the copy without answers names each drawing, so it does not give the number away", () => {
    expect(pictureWords("2 small red apples, 1 big star")).toBe(
      "small red apple, small red apple, big star",
    );
    const content = parseActivityText(
      "question_set",
      "Q: How many apples?\nPicture: 3 apples\nOption: 2\nOption: 3\nPicture: 2 leaves\nA: 3\nFeedback: Count again and touch each apple once.",
    );
    const student = activityText("question_set", content, { answers: false });
    expect(student).toContain("Picture: apple, apple, apple");
    expect(student).toContain("Picture: leaf, leaf");
    expect(student).not.toContain("3 apples");
    expect(activityText("question_set", content, { answers: true })).toContain(
      "Picture: 3 apples",
    );
  });

  it("tells the teacher what can be drawn", () => {
    expect(() =>
      parseActivityText(
        "question_set",
        "Q: What?\nPicture: dragon\nA: x\nFeedback: Look at the picture once more.",
      ),
    ).toThrow(/cannot draw.*apple/);
  });

  it.each(PICTURE_SAMPLES.map((s) => [s.id, s] as const))(
    "sample %s is valid, round-trips, prints and hides its answers",
    async (_id, sample) => {
      const content = parseActivityText("question_set", sample.body);
      const text = activityText("question_set", content, { answers: true });
      expect(parseActivityText("question_set", text)).toEqual(content);
      for (const q of content.questions!) {
        expect(q.picture || q.optionPictures?.every(Boolean)).toBeTruthy();
        expect(
          q.options.filter((o) => checkAnswer(q, o) === "understood"),
        ).toHaveLength(1);
      }
      const student = studentContent(content);
      expect(student.questions!.every((q) => !q.answer && !q.feedback)).toBe(
        true,
      );
      const pdf = await renderWorksheetPdf(
        sample.title,
        worksheetBlocks(
          {
            title: sample.title,
            subjectName: "Maths",
            conceptTitle: sample.stage,
            type: "question_set",
            content,
          },
          false,
        ),
        new Date(0),
      );
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    },
  );
});
