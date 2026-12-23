import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { weekStartOf } from "@/modules/education/learning-notes";
import { learningNoteText } from "@/modules/notifications/learning-note-job";

vi.mock("server-only", () => ({}));

/** Phase 64 (ADR-0069): the weekly note's week and words, and where interventions may never appear. */
describe("weekly learning note", () => {
  it("weeks start on Monday", () => {
    expect(weekStartOf("2026-12-21")).toBe("2026-12-21"); // Monday
    expect(weekStartOf("2026-12-23")).toBe("2026-12-21");
    expect(weekStartOf("2026-12-27")).toBe("2026-12-21"); // Sunday
    expect(weekStartOf("2026-12-28")).toBe("2026-12-28");
  });

  it("says what was taught and the teachers' tips, child by child, in Hindi and English", () => {
    const words = learningNoteText(
      [
        {
          child: "Aarav",
          subject: "Maths",
          concept: "Equivalent fractions",
          tipEn: "Fold a roti in half twice.",
          tipHi: "रोटी को दो बार आधा मोड़ें।",
        },
        {
          child: "Aarav",
          subject: "Science",
          concept: "Plants need light",
          tipEn: "",
          tipHi: "",
        },
        {
          child: "Meera",
          subject: "Maths",
          concept: "Place value",
          tipEn: "Count coins in tens.",
          tipHi: "",
        },
      ],
      "Sunrise School",
    );
    expect(words.english).toBe(
      [
        "What was taught this week, and how you can help at home:",
        "Aarav:",
        "• Maths: Equivalent fractions — Fold a roti in half twice.",
        "• Science: Plants need light",
        "Meera:",
        "• Maths: Place value — Count coins in tens.",
      ].join("\n"),
    );
    // Hindi falls back to the English tip when no Hindi one was written.
    expect(words.hindi).toContain(
      "• Maths: Place value — Count coins in tens.",
    );
    expect(words.hindi).toContain("रोटी को दो बार आधा मोड़ें।");
    expect(words.summary).toBe(
      "Aarav: Equivalent fractions; Aarav: Plants need light; Meera: Place value — Sunrise School",
    );
  });
});

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });

describe("interventions stay with staff", () => {
  it("no student or parent page or portal module reads interventions or talking points", () => {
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
          /education\/interventions|interventionRecords|intervention_records|meetingTalkingPoints/.test(
            source,
          )
        )
          offending.push(file);
      }
    expect(offending).toEqual([]);
  });

  it("the weekly note is built from lessons and tips only: never evidence, marks or results", () => {
    const source = readFileSync(
      "src/modules/education/learning-notes.ts",
      "utf8",
    );
    expect(source).not.toMatch(
      /assessment_evidence|exam_|result_publications|student_results|learning_recommendations|intervention_records/,
    );
  });
});
