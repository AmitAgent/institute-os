import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  attendanceLow,
  consecutiveAbsences,
  DEFAULT_THRESHOLDS as T,
  marksDrop,
  newerThan,
  type AttendanceMark,
} from "@/modules/students/early-warning-rules";

const days = (statuses: AttendanceMark["status"][], start = 1) =>
  statuses.map((status, i) => ({
    on: `2026-12-${String(start + i).padStart(2, "0")}`,
    status,
  }));

describe("early-warning rules (Phase 74, ADR-0079)", () => {
  const window = { from: "2026-12-01", to: "2026-12-31" };

  it("attendance below the threshold, with leave excused and a minimum of registers", () => {
    // 6 present, 4 absent = 60%: flagged.
    const low = attendanceLow(
      days([...Array(6).fill("present"), ...Array(4).fill("absent")]),
      window,
      T,
    );
    expect(low).toMatchObject({
      kind: "attendance_low",
      percent: 60,
      absent: 4,
    });
    // Leave is not absence: 6 present, 4 leave = 100% of counted registers.
    expect(
      attendanceLow(
        days([...Array(6).fill("present"), ...Array(4).fill("leave")]),
        window,
        T,
      ),
    ).toBeNull();
    // Too few registers to say anything.
    expect(attendanceLow(days(["absent", "absent"]), window, T)).toBeNull();
    // Late counts as attended.
    expect(
      attendanceLow(
        days([...Array(8).fill("late"), "absent", "absent"]),
        window,
        T,
      ),
    ).toBeNull();
  });

  it("consecutive absences count the latest registers, skipping leave", () => {
    expect(
      consecutiveAbsences(
        days(["present", "absent", "leave", "absent", "absent"]),
        T,
      ),
    ).toMatchObject({ dates: ["2026-12-02", "2026-12-04", "2026-12-05"] });
    expect(
      consecutiveAbsences(days(["absent", "absent", "absent", "present"]), T),
    ).toBeNull();
  });

  it("a marks drop compares the student only with their own earlier exams", () => {
    const flag = marksDrop(
      [
        { exam: "Unit 1", on: "2026-10-01", percent: 80 },
        { exam: "Unit 2", on: "2026-11-01", percent: 70 },
        { exam: "Unit 3", on: "2026-12-01", percent: 55 },
      ],
      T,
    );
    expect(flag).toMatchObject({ kind: "marks_drop", drop: 20 });
    expect(
      marksDrop(
        [
          { exam: "Unit 1", on: "2026-10-01", percent: 60 },
          { exam: "Unit 2", on: "2026-11-01", percent: 50 },
        ],
        T,
      ),
    ).toBeNull();
    expect(
      marksDrop([{ exam: "Only", on: "2026-10-01", percent: 10 }], T),
    ).toBeNull();
  });

  it("after a review only newer evidence raises a flag again", () => {
    const e = consecutiveAbsences(days(["absent", "absent", "absent"]), T)!;
    expect(newerThan(e, null)).toBe(true);
    expect(newerThan(e, "2026-12-03")).toBe(false);
    expect(newerThan(e, "2026-12-02")).toBe(true);
  });

  it("no student or parent page reaches early-warning code", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
        f.isDirectory()
          ? files(path.join(dir, f.name))
          : [path.join(dir, f.name)],
      );
    for (const dir of [
      "src/app/(student)",
      "src/app/(parent)",
      "src/modules/student-portal",
      "src/modules/parent-portal",
    ])
      for (const f of files(dir))
        expect(readFileSync(f, "utf8"), f).not.toMatch(/early.?warning/i);
  });
});
