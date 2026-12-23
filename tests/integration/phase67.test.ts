import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { placeEnrollmentInSection } from "@/modules/academics-school";
import { confirmNewStudent } from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
import {
  getAttendanceSheet,
  openAttendanceSession,
  submitAttendanceSession,
} from "@/modules/attendance";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 67: what the attendance register guarantees and the card (Phase 68) relies on, beyond the Phase 20 and 39
 * suites (docs/development/attendance-contract.md).
 */
let w: EducationWorld;
const db = () => w.handle.db;

async function addStudent(name: string) {
  const { id: application } = await createApplication(db(), w.ctx.owner, {
    applicantName: name,
    dateOfBirth: "2015-03-02",
    guardianName: `Guardian ${name.split(" ")[1]}`,
    guardianPhone: "90000 54321",
  });
  await confirmNewStudent(db(), w.ctx.owner, application);
  await selectBranchProgram(db(), w.ctx.owner, application, w.ids.pNorth!);
  await submitApplication(db(), w.ctx.owner, application);
  await approveApplication(db(), w.ctx.owner, application);
  const { enrollmentId } = await activateApplication(
    db(),
    w.ctx.owner,
    application,
  );
  await placeEnrollmentInSection(db(), w.ctx.owner, {
    enrollmentId,
    sectionId: w.ids.sec5A!,
  });
  return enrollmentId;
}

beforeAll(async () => {
  w = await educationWorld("p67");
  w.ids.zoya = await addStudent("Zoya Khan");
  w.ids.bhavna = await addStudent("Bhavna Rao");
}, 120_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 67: the register contract", () => {
  it("the register lists students by name, with the admission number", async () => {
    const { id } = await openAttendanceSession(db(), w.ctx.teacherA, {
      group: { sectionId: w.ids.sec5A! },
      date: w.today,
      label: "Morning",
    });
    w.ids.session = id;
    const sheet = (await getAttendanceSheet(db(), w.ctx.teacherA, id))!;
    expect(sheet.rows.map((r) => r.fullName)).toEqual([
      "Aarav Kumarswamy",
      "Bhavna Rao",
      "Zoya Khan",
    ]);
    for (const row of sheet.rows) expect(row).toHaveProperty("admissionNumber");
    // Another teacher, another institute: nothing.
    expect(await getAttendanceSheet(db(), w.ctx.teacherB, id)).toBeNull();
    expect(await getAttendanceSheet(db(), w.ctx.ownerBeta, id)).toBeNull();
  });

  it("the sheet keeps the fields the register and the card read", async () => {
    const draft = (await getAttendanceSheet(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(Object.keys(draft).sort()).toEqual(
      [
        "branchId",
        "canCorrect",
        "canMark",
        "counts",
        "groupKey",
        "groupLabel",
        "id",
        "rows",
        "sessionDate",
        "sessionLabel",
        "status",
        "submittedAt",
      ].sort(),
    );
    expect(Object.keys(draft.rows[0]!).sort()).toEqual(
      [
        "admissionNumber",
        "enrollmentId",
        "fullName",
        "recordId",
        "status",
        "studentId",
      ].sort(),
    );
    expect(draft).toMatchObject({
      status: "draft",
      canMark: true,
      groupKey: `section:${w.ids.sec5A}`,
    });
    await submitAttendanceSession(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
      draft.rows.map((r, i) => ({
        enrollmentId: r.enrollmentId,
        status: i === 0 ? "absent" : "present",
      })),
    );
    const done = (await getAttendanceSheet(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(done).toMatchObject({
      status: "submitted",
      canMark: false,
      counts: { present: 2, absent: 1, late: 0, leave: 0 },
    });
    expect(done.submittedAt).toBeInstanceOf(Date);
  });
});
