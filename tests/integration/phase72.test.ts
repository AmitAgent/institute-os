import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import { placeEnrollmentInSection } from "@/modules/academics-school";
import { shiftDay } from "@/modules/attendance";
import {
  addSuggestedBands,
  approveActivity,
  assignActivity,
  createActivity,
  listAgeBands,
  publishActivity,
  setGroupBand,
} from "@/modules/education/activities";
import {
  createCreativeTask,
  getExperiencePage,
  recordCreativeResult,
  setChoiceSet,
} from "@/modules/education/experience";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import { getEntrySheet } from "@/modules/education/practice";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  addChildInterest,
  childInterests,
  deleteChildInterest,
} from "@/modules/parent-portal";
import {
  addMyInterest,
  deleteMyInterest,
  deleteMyReflection,
  myAttemptReflection,
  myInterests,
  myLearningHistory,
  myPractice,
  saveMyAnswer,
  startMyPractice,
  submitMyAttempt,
  writeMyReflection,
} from "@/modules/student-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 72 (ADR-0077): choice, offline routes, creative tasks, voluntary interests and reflections. Interests are
 * optional and deletable; reflections are the student's own, never graded; a student never sees teacher notes or
 * other children's records; every published activity has an offline route.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };
const key5A = () => `section:${w.ids.sec5A}`;
let student: AccessContext;
let otherStudent: AccessContext;
let parent: AccessContext;

const body = `Text: Equal fractions.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Feedback: Multiply the top and the bottom by the same number.`;

const login = async (email: string, roleKey: string) => {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  await grantMembershipUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id },
    script,
  );
  await assignRoleUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id, roleKey },
    script,
  );
  const result = await resolveAccess(db(), {
    userId: user!.id,
    tenantId: w.ids.alpha!,
  });
  if (!result.ok) throw new Error("no access");
  return result.context;
};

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

async function activity(title: string, offline?: string) {
  const { id } = await createActivity(db(), w.ctx.teacherA, {
    conceptId: w.ids.concept!,
    type: "question_set",
    bandId: w.ids.primary!,
    language: "en",
    title,
    body,
    offlineAlternative: offline,
  });
  await assignActivity(db(), w.ctx.teacherA, id, key5A());
  await approveActivity(db(), w.ctx.teacherA, id);
  await publishActivity(db(), w.ctx.teacherA, id);
  return id;
}

const studentOf = async (enrollmentId: string) =>
  (
    await w.sql<{ student_id: string }>(
      "select student_id from student_enrollments where id = $1",
      [enrollmentId],
    )
  )[0]!.student_id;

beforeAll(async () => {
  w = await educationWorld("p72");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
    "education.experience",
    "students.history",
  );
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -2),
    note: "Equivalent fractions",
    language: "en",
    concepts: ["Equivalent fractions"],
  });
  await confirmLessonRecord(db(), w.ctx.teacherA, id);
  w.ids.concept = (
    await w.sql<{ id: string }>(
      "select id from concepts where tenant_id = $1",
      [w.ids.alpha],
    )
  )[0]!.id;
  await addSuggestedBands(db(), w.ctx.owner);
  w.ids.primary = (await listAgeBands(db(), w.ids.alpha!)).find(
    (b) => b.name === "Primary",
  )!.id;
  await setGroupBand(db(), w.ctx.owner, key5A(), w.ids.primary);
  w.ids.story = await activity("A fraction story");
  w.ids.puzzle = await activity(
    "Fraction puzzle",
    "Cut a paper strip into equal parts and show your teacher two that make a half.",
  );
  w.ids.explain = await activity("Explain it yourself");

  w.ids.studentA = await studentOf(w.ids.enrollmentA!);
  student = await login("aarav.student@example.in", "student");
  await w.sql("update students set membership_id = $1 where id = $2", [
    student.membershipId,
    w.ids.studentA,
  ]);
  w.ids.enrollmentB = await addStudent("Bina Rao");
  w.ids.studentB = await studentOf(w.ids.enrollmentB);
  otherStudent = await login("bina.student@example.in", "student");
  await w.sql("update students set membership_id = $1 where id = $2", [
    otherStudent.membershipId,
    w.ids.studentB,
  ]);
  const { id: guardianId } = await createGuardian(db(), w.ctx.owner, {
    fullName: "Parent Kumarswamy",
    phone: "90000 66666",
  });
  const { id: linkId } = await linkGuardian(db(), w.ctx.owner, {
    studentId: w.ids.studentA,
    guardianId,
    details: {
      relationshipType: "father",
      isPrimaryContact: true,
      mayReceiveMessages: true,
      permittedAccess: ["homework"],
    },
  });
  await verifyLink(db(), w.ctx.owner, linkId, "in_person");
  parent = await login("kumarswamy.parent@example.in", "parent");
  await w.sql("update guardians set membership_id = $1 where id = $2", [
    parent.membershipId,
    guardianId,
  ]);
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 72: offline routes and choice", () => {
  it("every published activity has an offline route; a teacher's own is shown", async () => {
    const [{ n }] = (await w.sql<{ n: number }>(
      "select count(*)::int as n from learning_activities where status = 'published' and btrim(offline_alternative) = ''",
    )) as [{ n: number }];
    expect(n).toBe(0);
    const list = (await myPractice(db(), student))!;
    const puzzle = list.items.find((i) => i.activityId === w.ids.puzzle)!;
    expect(puzzle.offlineAlternative).toMatch(/paper strip/);
    expect(
      list.items.find((i) => i.activityId === w.ids.story)!.offlineAlternative,
    ).toMatch(/on paper/);
    await expect(
      w.sql(
        "update learning_activities set offline_alternative = '  ' where id = $1",
        [w.ids.story],
      ),
    ).rejects.toBeTruthy();
  });

  it("the teacher narrows the choice to two; students then see only those, and none offers all again", async () => {
    expect((await myPractice(db(), student))!.items).toHaveLength(3);
    await expect(
      setChoiceSet(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
        activityIds: [w.ids.story!],
      }),
    ).rejects.toBeTruthy();
    await setChoiceSet(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      activityIds: [w.ids.story!, w.ids.puzzle!],
    });
    expect(
      (await myPractice(db(), student))!.items.map((i) => i.title).sort(),
    ).toEqual(["A fraction story", "Fraction puzzle"]);
    // Another teacher cannot change 5A's choice.
    await expect(
      setChoiceSet(db(), w.ctx.teacherB, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
        activityIds: [],
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await setChoiceSet(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      activityIds: [],
    });
    expect((await myPractice(db(), student))!.items).toHaveLength(3);
  });
});

describe("Phase 72: interests", () => {
  it("are optional: nothing is held back without them", async () => {
    expect(await myInterests(db(), student)).toEqual({
      interests: [],
      prompt: null,
    });
    expect((await myPractice(db(), student))!.items).toHaveLength(3);
  });

  it("the student and a linked guardian add and delete them; another family cannot", async () => {
    await addMyInterest(db(), student, "Cricket");
    await addChildInterest(db(), parent, w.ids.studentA!, "Cooking");
    const mine = (await myInterests(db(), student))!;
    expect(mine.interests.map((i) => [i.interest, i.addedBy])).toEqual([
      ["Cricket", "student"],
      ["Cooking", "guardian"],
    ]);
    expect(["Cricket", "Cooking"]).toContain(mine.prompt);
    // Another child, and a guardian of another child, see nothing and change nothing.
    expect((await myInterests(db(), otherStudent))!.interests).toEqual([]);
    await expect(
      childInterests(db(), parent, w.ids.studentB!),
    ).resolves.toBeNull();
    await expect(
      addChildInterest(db(), parent, w.ids.studentB!, "Kites"),
    ).rejects.toMatchObject({ code: "not_found" });
    await deleteMyInterest(db(), otherStudent, mine.interests[0]!.id);
    expect((await myInterests(db(), student))!.interests).toHaveLength(2);
    // Either may delete any of them.
    await deleteChildInterest(
      db(),
      parent,
      w.ids.studentA!,
      mine.interests[0]!.id,
    );
    await deleteMyInterest(db(), student, mine.interests[1]!.id);
    expect((await myInterests(db(), student))!.interests).toEqual([]);
    const [{ n }] = (await w.sql<{ n: number }>(
      "select count(*)::int as n from student_interests where student_id = $1",
      [w.ids.studentA],
    )) as [{ n: number }];
    expect(n).toBe(0);
    // The interest itself never goes into the audit log.
    const audits = await w.sql<{ new_values: unknown }>(
      "select new_values from audit_logs where action like 'student_interest.%' and tenant_id = $1",
      [w.ids.alpha],
    );
    expect(audits).toHaveLength(4);
    expect(JSON.stringify(audits)).not.toMatch(/Cricket|Cooking/);
  });
});

describe("Phase 72: reflections", () => {
  it("are voluntary, after the student's own handed-in try, seen by the teacher, never graded, deletable", async () => {
    const { attemptId } = (await startMyPractice(
      db(),
      student,
      w.ids.story!,
      "phase72-try-1",
    ))!;
    expect(await myAttemptReflection(db(), student, attemptId)).toBeNull();
    await saveMyAnswer(db(), student, attemptId, 0, "2/4");
    await submitMyAttempt(db(), student, attemptId);
    expect(await myAttemptReflection(db(), student, attemptId)).toEqual({
      prompts: ["easy", "tricky", "next"],
      answers: null,
    });
    // Another student cannot read or write it.
    expect(await myAttemptReflection(db(), otherStudent, attemptId)).toBeNull();
    await expect(
      writeMyReflection(db(), otherStudent, attemptId, { easy: "x" }),
    ).rejects.toMatchObject({ code: "not_found" });
    await writeMyReflection(db(), student, attemptId, {
      easy: "Multiplying both numbers",
      tricky: "Knowing which number to pick",
    });
    const sheet = (await getEntrySheet(
      db(),
      w.ctx.teacherA,
      w.ids.story!,
      key5A(),
    ))!;
    expect(
      sheet.students.find((s) => s.enrollmentId === w.ids.enrollmentA)!
        .reflection,
    ).toEqual({
      easy: "Multiplying both numbers",
      tricky: "Knowing which number to pick",
    });
    await deleteMyReflection(db(), student, attemptId);
    expect(
      (await myAttemptReflection(db(), student, attemptId))!.answers,
    ).toBeNull();
    // A retry is always allowed after handing in.
    const again = await startMyPractice(
      db(),
      student,
      w.ids.story!,
      "phase72-try-2",
    );
    expect(again!.attemptId).not.toBe(attemptId);
  });
});

describe("Phase 72: creative tasks", () => {
  it("the teacher records the result in the learning history; the student sees the comment, never the staff note or others' records", async () => {
    const { id: taskId } = await createCreativeTask(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      kind: "draw",
      title: "Draw equal parts",
      instructions: "Draw a roti cut into halves and quarters.",
    });
    await recordCreativeResult(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      taskId,
      enrollmentId: w.ids.enrollmentA!,
      result: "reviewed",
      comment: "Lovely clear drawing.",
    });
    await recordCreativeResult(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      taskId,
      enrollmentId: w.ids.enrollmentB!,
      result: "not_attempted",
    });
    // Recording again keeps the earlier version.
    await recordCreativeResult(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      taskId,
      enrollmentId: w.ids.enrollmentA!,
      result: "reviewed",
      comment: "Lovely clear drawing, with quarters too.",
    });
    const page = (await getExperiencePage(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.tasks[0]!.results).toHaveLength(2);
    await w.sql(
      "update student_activity_records set internal_note = 'Staff only: check fine motor skills', version = version + 1 where enrollment_id = $1 and kind = 'project'",
      [w.ids.enrollmentA],
    );
    const history = (await myLearningHistory(db(), student))!;
    const text = JSON.stringify(history);
    expect(text).toContain("Draw equal parts");
    expect(text).toContain("with quarters too");
    expect(text).not.toContain("Staff only");
    expect(text).not.toContain("Bina");
    const [{ n }] = (await w.sql<{ n: number }>(
      "select count(*)::int as n from student_activity_record_versions v join student_activity_records r on r.id = v.record_id where r.enrollment_id = $1",
      [w.ids.enrollmentA],
    )) as [{ n: number }];
    expect(n).toBe(2);
    // Another teacher cannot record for 5A.
    await expect(
      recordCreativeResult(db(), w.ctx.teacherB, {
        groupKey: key5A(),
        taskId,
        enrollmentId: w.ids.enrollmentA!,
        result: "excused",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
