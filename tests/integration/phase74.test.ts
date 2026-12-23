import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  openAttendanceSession,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import {
  addDemoGradeScale,
  addPaper,
  approveMarkSheet,
  createExamination,
  openMarkSheet,
  publishMarkSheet,
  submitMarkSheet,
} from "@/modules/examinations";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  EarlyWarningError,
  getFlag,
  listFlags,
  reviewFlag,
  saveThresholds,
  scanInstitute,
  scanNow,
} from "@/modules/students/early-warning";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 74 (ADR-0079): early-warning flags come only from submitted registers and published marks, carry their
 * evidence, are reviewed by a person in scope, are never duplicated while open, and come back only on new evidence.
 */
let w: EducationWorld;
const db = () => w.handle.db;

async function register(
  day: string,
  status: "present" | "absent" | "leave",
  submit = true,
) {
  const { id } = await openAttendanceSession(db(), w.ctx.teacherA, {
    group: { sectionId: w.ids.sec5A! },
    date: day,
    label: "Morning",
  });
  if (submit)
    await submitAttendanceSession(db(), w.ctx.teacherA, id, [
      { enrollmentId: w.ids.enrollmentA!, status },
    ]);
}

async function publishedExam(name: string, heldOn: string, marks: string) {
  const { id: examId } = await createExamination(db(), w.ctx.owner, {
    kind: "school",
    category: "unit_test",
    name,
    classId: w.ids.class5!,
    academicYearId: w.ids.year!,
    gradeScaleId: w.ids.scale!,
  });
  const { id: paperId } = await addPaper(db(), w.ctx.owner, examId, {
    subjectId: w.ids.maths!,
    maxMarks: "50",
    passMarks: "",
    heldOn,
  });
  const { id } = await openMarkSheet(db(), w.ctx.teacherA, paperId, {
    sectionId: w.ids.sec5A!,
  });
  await submitMarkSheet(db(), w.ctx.teacherA, id, [
    { enrollmentId: w.ids.enrollmentA!, absent: false, marks },
  ]);
  await approveMarkSheet(db(), w.ctx.principal, id);
  await publishMarkSheet(db(), w.ctx.owner, id);
}

beforeAll(async () => {
  w = await educationWorld("p74");
  w.ids.scale = (await addDemoGradeScale(db(), w.ctx.owner)).id;
  // Present on days -20 to -14, absent -8 and -7, present -6, leave -4, absent -3 and -2.
  for (let d = 20; d >= 14; d--)
    await register(shiftDay(w.today, -d), "present");
  await register(shiftDay(w.today, -8), "absent");
  await register(shiftDay(w.today, -7), "absent");
  await register(shiftDay(w.today, -6), "present");
  await register(shiftDay(w.today, -4), "leave");
  await register(shiftDay(w.today, -3), "absent");
  await register(shiftDay(w.today, -2), "absent");
  // A draft register is never read.
  await register(shiftDay(w.today, -1), "absent", false);
  await publishedExam("Unit 1", shiftDay(w.today, -40), "40");
  await publishedExam("Unit 2", shiftDay(w.today, -10), "25");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 74: early-warning indicators", () => {
  it("does nothing while switched off", async () => {
    expect(await scanInstitute(db(), w.ids.alpha!)).toEqual({
      raised: 0,
      stillOpen: 0,
    });
    await expect(scanNow(db(), w.ctx.owner)).rejects.toBeInstanceOf(
      FeatureOffError,
    );
    expect(await listFlags(db(), w.ctx.teacherA)).toBeNull();
    await w.enable("students.early_warning");
  });

  it("raises flags with their evidence from submitted registers and published marks only", async () => {
    expect(await scanNow(db(), w.ctx.owner)).toEqual({
      raised: 2,
      stillOpen: 0,
    });
    const flags = (await listFlags(db(), w.ctx.owner))!;
    const kinds = Object.fromEntries(flags.map((f) => [f.kind, f]));
    // 8 present + 4 absent = 66.7% (the leave is excused, the draft register not read); the default is 75%.
    expect(kinds.attendance_low!.evidence).toMatchObject({
      present: 8,
      absent: 4,
      leave: 1,
      percent: 66.7,
    });
    // Only two absences in a row (the leave skipped): below the default of three.
    expect(kinds.consecutive_absences).toBeUndefined();
    expect(kinds.marks_drop!.evidence).toMatchObject({
      latest: { exam: "Unit 2", percent: 50 },
      earlier: [{ exam: "Unit 1", percent: 80 }],
      drop: 30,
    });
    w.ids.marksFlag = kinds.marks_drop!.id;
    w.ids.attendanceFlag = kinds.attendance_low!.id;
    // Running again adds nothing while they are open.
    expect(await scanInstitute(db(), w.ids.alpha!)).toEqual({
      raised: 0,
      stillOpen: 2,
    });
  });

  it("consecutive absences follow the institute's threshold", async () => {
    await expect(
      saveThresholds(db(), w.ctx.teacherA, {
        attendanceDays: 30,
        attendanceBelowPercent: 75,
        minSessions: 8,
        consecutiveAbsences: 2,
        marksDropPercent: 15,
      }),
    ).rejects.toBeInstanceOf(EarlyWarningError);
    await saveThresholds(db(), w.ctx.owner, {
      attendanceDays: 30,
      attendanceBelowPercent: 75,
      minSessions: 8,
      consecutiveAbsences: 2,
      marksDropPercent: 15,
    });
    expect((await scanInstitute(db(), w.ids.alpha!)).raised).toBe(1);
    const [flag] = (await listFlags(db(), w.ctx.owner))!.filter(
      (f) => f.kind === "consecutive_absences",
    );
    // The leave between the absences is skipped; the draft register is not read.
    expect(flag!.evidence).toMatchObject({
      dates: [shiftDay(w.today, -3), shiftDay(w.today, -2)],
    });
  });

  it("only staff in scope see or review a flag; families never", async () => {
    expect((await listFlags(db(), w.ctx.teacherA))!.length).toBe(3);
    expect(await listFlags(db(), w.ctx.teacherB)).toEqual([]);
    expect(await listFlags(db(), w.ctx.teacherC)).toEqual([]);
    expect(await listFlags(db(), w.ctx.accountant)).toBeNull();
    expect(await listFlags(db(), w.ctx.coordinatorSouth)).toEqual([]);
    expect(await getFlag(db(), w.ctx.teacherB, w.ids.marksFlag!)).toBeNull();
    expect(await getFlag(db(), w.ctx.ownerBeta, w.ids.marksFlag!)).toBeNull();
    await expect(
      reviewFlag(db(), w.ctx.teacherB, w.ids.marksFlag!, {
        outcome: "no_action",
        note: "x",
      }),
    ).rejects.toBeInstanceOf(EarlyWarningError);
  });

  it("a person records what was done; the flag never changes after", async () => {
    await expect(
      reviewFlag(db(), w.ctx.teacherA, w.ids.marksFlag!, {
        outcome: "action_taken",
        note: "",
      }),
    ).rejects.toThrow(/Write what was done/);
    await reviewFlag(db(), w.ctx.teacherA, w.ids.marksFlag!, {
      outcome: "action_taken",
      note: "Spoke with Aarav; he was unwell that week. Extra practice planned.",
    });
    await expect(
      reviewFlag(db(), w.ctx.teacherA, w.ids.marksFlag!, {
        outcome: "dismissed",
      }),
    ).rejects.toThrow(/Already reviewed/);
    await expect(
      w.sql("update early_warning_flags set evidence = '{}' where id = $1", [
        w.ids.marksFlag,
      ]),
    ).rejects.toThrow();
    await expect(
      w.sql("delete from early_warning_flags where id = $1", [w.ids.marksFlag]),
    ).rejects.toThrow(/kept/);
    // The same exam does not raise it again after the review.
    expect((await scanInstitute(db(), w.ids.alpha!)).raised).toBe(0);
    const audit = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'early_warning.reviewed'",
    );
    expect(audit[0]!.n).toBe(1);
  });
});
