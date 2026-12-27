import { describe, expect, it } from "vitest";
import { upcomingFrom, type ExamRow } from "@/modules/student-portal/exams";

const row = (examId: string, more: Partial<ExamRow> = {}): ExamRow => ({
  examId,
  name: examId,
  groupName: "Class 5",
  startsOn: null,
  endsOn: null,
  subjectName: null,
  heldOn: null,
  ...more,
});
const paper = (examId: string, subjectName: string, heldOn: string | null) =>
  row(examId, {
    subjectName,
    heldOn,
    startsOn: "2026-08-20",
    endsOn: "2026-08-30",
  });
const TODAY = "2026-08-24";

describe("upcoming exams for a student (Phase 98)", () => {
  it("lists papers from today on, in date order, and never the ones already held", () => {
    const [exam] = upcomingFrom(
      [
        paper("Unit test", "Science", "2026-08-26"),
        paper("Unit test", "Hindi", "2026-08-23"),
        paper("Unit test", "Maths", "2026-08-24"),
        paper("Unit test", "Art", null),
      ],
      TODAY,
    );
    expect(exam).toMatchObject({ from: "2026-08-24", to: "2026-08-26" });
    expect(exam!.papers.map((p) => p.subjectName)).toEqual([
      "Maths",
      "Science",
    ]);
  });

  it("an exam whose papers are all over is gone, even before its last day", () => {
    expect(upcomingFrom([paper("Over", "Hindi", "2026-08-23")], TODAY)).toEqual(
      [],
    );
  });

  it("without paper dates the exam's own dates count; without any date it is left out", () => {
    const list = upcomingFrom(
      [
        row("Later", { startsOn: "2026-09-10", endsOn: "2026-09-20" }),
        row("Running", { startsOn: "2026-08-20", endsOn: "2026-08-25" }),
        row("One day", { startsOn: "2026-09-01" }),
        row("Past", { startsOn: "2026-08-01", endsOn: "2026-08-23" }),
        row("No date"),
      ],
      TODAY,
    );
    expect(list.map((e) => [e.name, e.from, e.to])).toEqual([
      ["Running", "2026-08-24", "2026-08-25"],
      ["One day", "2026-09-01", "2026-09-01"],
      ["Later", "2026-09-10", "2026-09-20"],
    ]);
  });
});
