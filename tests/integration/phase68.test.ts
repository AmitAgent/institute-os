import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockStorage } from "@/integrations/storage/mock";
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
  getRegisterCards,
  openAttendanceSession,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import {
  createLearningItem,
  publishLearningItem,
} from "@/modules/learning/items";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 68 (ADR-0073): the attendance student card. Off by default; the register's own reading rule; only students on
 * that register; facts only; marking is unchanged with the card on.
 */
let w: EducationWorld;
const db = () => w.handle.db;

async function addStudent(name: string, section: string) {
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
    sectionId: w.ids[section]!,
  });
  return enrollmentId;
}

const observe = async (
  enrollmentId: string,
  observedOn: string,
  note: string,
) => {
  const [row] = await w.sql<{ id: string }>(
    `insert into teacher_observations (tenant_id, student_id, enrollment_id, observed_on, note, written_by_user_id)
     select tenant_id, student_id, id, $2, $3, $4 from student_enrollments where id = $1 returning id`,
    [enrollmentId, observedOn, note, w.ctx.teacherA.userId],
  );
  return row!.id;
};

beforeAll(async () => {
  w = await educationWorld("p68");
  w.ids.other = await addStudent("Neha Joshi", "sec5B");
  await w.enable("education.lessons");
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: `section:${w.ids.sec5A}`,
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -1),
    note: "Equivalent fractions with paper strips",
    language: "en",
    concepts: ["Equivalent fractions"],
  });
  await confirmLessonRecord(db(), w.ctx.teacherA, id);
  const storage = new MockStorage("phase68-test-secret");
  const { id: item } = await createLearningItem(db(), storage, w.ctx.teacherA, {
    kind: "homework",
    title: "Fractions worksheet",
    body: "Exercise 3.2, questions 1 to 10.",
    dueOn: shiftDay(w.today, 2),
    groups: [{ sectionId: w.ids.sec5A! }],
  });
  await publishLearningItem(db(), w.ctx.teacherA, item);
  await observe(
    w.ids.enrollmentA!,
    shiftDay(w.today, -3),
    "Explained halves to a neighbour with the strips.",
  );
  await observe(
    w.ids.other!,
    w.today,
    "Another class: must never appear in 5A's register.",
  );
  const { id: session } = await openAttendanceSession(db(), w.ctx.teacherA, {
    group: { sectionId: w.ids.sec5A! },
    date: w.today,
    label: "Morning",
  });
  w.ids.session = session;
}, 120_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 68: the attendance student card", () => {
  it("is off by default: nothing is read", async () => {
    expect(
      await getRegisterCards(db(), w.ctx.teacherA, w.ids.session!),
    ).toBeNull();
  });

  it("compact: the class's last lesson and latest homework, no observations", async () => {
    await setFeatureFlag(db(), w.ctx.owner, {
      key: "attendance.card",
      enabled: true,
    });
    const cards = (await getRegisterCards(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(cards.mode).toBe("compact");
    expect(cards.lastLesson).toMatchObject({
      subject: "Mathematics",
      note: "Equivalent fractions with paper strips",
    });
    expect(cards.homework).toMatchObject({ title: "Fractions worksheet" });
    expect(cards.students.every((s) => s.observation === null)).toBe(true);
  });

  it("detailed: the latest observation, only for students on this register; withdrawn and old ones never", async () => {
    await setFeatureFlag(db(), w.ctx.owner, {
      key: "attendance.card_detailed",
      enabled: true,
    });
    const old = await observe(
      w.ids.enrollmentA!,
      shiftDay(w.today, -40),
      "Old note",
    );
    void old;
    const cards = (await getRegisterCards(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    const sheet = (await getAttendanceSheet(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(cards.students.map((s) => s.enrollmentId)).toEqual(
      sheet.rows.map((r) => r.enrollmentId),
    );
    expect(cards.students.map((s) => s.enrollmentId)).not.toContain(
      w.ids.other,
    );
    expect(JSON.stringify(cards)).not.toContain("Another class");
    expect(cards.students[0]!.observation).toMatchObject({
      note: "Explained halves to a neighbour with the strips.",
    });
    await w.sql(
      "update teacher_observations set withdrawn_at = now(), withdrawn_by_user_id = $2, withdraw_reason = 'Wrong child' where enrollment_id = $1 and observed_on = $3",
      [w.ids.enrollmentA, w.ctx.teacherA.userId, shiftDay(w.today, -3)],
    );
    const after = (await getRegisterCards(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(after.students[0]!.observation).toBeNull();
    for (const text of ["score", "rank", "weak", "slow"])
      expect(JSON.stringify(after).toLowerCase()).not.toContain(text);
  });

  it("follows the register's reading rule: another teacher or institute gets nothing", async () => {
    expect(
      await getRegisterCards(db(), w.ctx.teacherB, w.ids.session!),
    ).toBeNull();
    expect(
      await getRegisterCards(db(), w.ctx.ownerBeta, w.ids.session!),
    ).toBeNull();
    expect(
      await getRegisterCards(db(), w.ctx.teacherA, "not-a-uuid"),
    ).toBeNull();
  });

  it("marking and submitting work exactly as before with the card on", async () => {
    const sheet = (await getAttendanceSheet(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    await submitAttendanceSession(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
      sheet.rows.map((r) => ({
        enrollmentId: r.enrollmentId,
        status: "present",
      })),
    );
    expect(
      (await getAttendanceSheet(db(), w.ctx.teacherA, w.ids.session!))!.status,
    ).toBe("submitted");
    const cards = (await getRegisterCards(
      db(),
      w.ctx.teacherA,
      w.ids.session!,
    ))!;
    expect(cards.students).toHaveLength(sheet.rows.length);
  });
});
