import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockStorage } from "@/integrations/storage/mock";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  linkSubjectToCourse,
} from "@/modules/academics-coaching";
import {
  createSubject,
  placeEnrollmentInSection,
} from "@/modules/academics-school";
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
import { shiftDay } from "@/modules/attendance";
import {
  ContinuityError,
  familyLearningHistory,
  getLearningHistory,
  getWorkSheet,
  recordWorkStatus,
} from "@/modules/continuity";
import {
  correctObservation,
  recordObservation,
} from "@/modules/education/insights";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  createLearningItem,
  publishLearningItem,
} from "@/modules/learning/items";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import { createProgram, offerProgramAtBranch } from "@/modules/organisation";
import {
  handInChildHomework,
  myChildLearningHistory,
} from "@/modules/parent-portal";
import { assignStaffToBranchProgram, assignTeacher } from "@/modules/staff";
import { handInMyHomework, myLearningHistory } from "@/modules/student-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 69 (ADR-0074): homework statuses and the student learning history. Statuses are never merged; no record is
 * "not recorded"; excused is not a failure; enrollment scoping for school sections and coaching batches; tenant
 * isolation; every staff look is audited; families never see staff notes or observations.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };
const storage = new MockStorage("phase69-test-secret");
let student: AccessContext;
let parent: AccessContext;
const kids: Record<string, { enrollmentId: string; studentId: string }> = {};

async function enrol(name: string, pair: string) {
  const { id: application } = await createApplication(db(), w.ctx.owner, {
    applicantName: name,
    dateOfBirth: "2015-03-02",
    guardianName: `Guardian ${name.split(" ")[1]}`,
    guardianPhone: "90000 54321",
  });
  await confirmNewStudent(db(), w.ctx.owner, application);
  await selectBranchProgram(db(), w.ctx.owner, application, pair);
  await submitApplication(db(), w.ctx.owner, application);
  await approveApplication(db(), w.ctx.owner, application);
  const { enrollmentId } = await activateApplication(
    db(),
    w.ctx.owner,
    application,
  );
  const [row] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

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

async function homework(
  title: string,
  group: Record<string, string>,
  by = w.ctx.teacherA,
) {
  const { id } = await createLearningItem(db(), storage, by, {
    kind: "homework",
    title,
    body: "Do it neatly.",
    dueOn: shiftDay(w.today, 2),
    groups: [group as { sectionId: string }],
  });
  await publishLearningItem(db(), by, id);
  return id;
}

beforeAll(async () => {
  w = await educationWorld("p69");
  kids.aarav = {
    enrollmentId: w.ids.enrollmentA!,
    studentId: (
      await w.sql<{ student_id: string }>(
        "select student_id from student_enrollments where id = $1",
        [w.ids.enrollmentA],
      )
    )[0]!.student_id,
  };
  for (const [key, name] of [
    ["bhavna", "Bhavna Rao"],
    ["chitra", "Chitra Menon"],
    ["dev", "Dev Sharma"],
  ] as const) {
    kids[key] = await enrol(name, w.ids.pNorth!);
    await placeEnrollmentInSection(db(), w.ctx.owner, {
      enrollmentId: kids[key]!.enrollmentId,
      sectionId: key === "dev" ? w.ids.sec5B! : w.ids.sec5A!,
    });
  }

  // Coaching: an evening batch at North, taught by Teacher A.
  const coaching = (
    await createProgram(db(), w.ctx.owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  const pair = (
    await offerProgramAtBranch(db(), w.ctx.owner, {
      branchId: w.ids.north!,
      programId: coaching,
    })
  ).id;
  const physics = (
    await createSubject(db(), w.ctx.owner, {
      branchProgramId: pair,
      name: "Physics",
    })
  ).id;
  const course = (
    await createCourse(db(), w.ctx.owner, {
      branchProgramId: pair,
      name: "JEE Foundation",
    })
  ).id;
  await linkSubjectToCourse(db(), w.ctx.owner, course, physics);
  w.ids.evening = (
    await createBatch(db(), w.ctx.owner, {
      courseId: course,
      name: "Evening",
      slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
    })
  ).id;
  await assignStaffToBranchProgram(db(), w.ctx.owner, {
    staffId: w.ids.staffA!,
    branchProgramId: pair,
    startsOn: shiftDay(w.today, -90),
  });
  await assignTeacher(db(), w.ctx.owner, {
    staffId: w.ids.staffA!,
    kind: "subject_teacher",
    batchId: w.ids.evening,
    subjectId: physics,
    startsOn: shiftDay(w.today, -60),
  });
  kids.esha = await enrol("Esha Iyer", pair);
  await assignEnrollmentToBatch(db(), w.ctx.owner, {
    enrollmentId: kids.esha.enrollmentId,
    batchId: w.ids.evening,
  });

  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
  );
  for (const [day, note] of [
    [-6, "Fractions on a number line"],
    [-2, "Comparing fractions"],
  ] as const) {
    const { id } = await recordLesson(db(), w.ctx.teacherA, {
      groupKey: `section:${w.ids.sec5A}`,
      subjectId: w.ids.maths!,
      taughtOn: shiftDay(w.today, day),
      note,
      language: "en",
      concepts: ["Comparing fractions"],
    });
    await confirmLessonRecord(db(), w.ctx.teacherA, id);
  }
  w.ids.hw5A = await homework("Fractions worksheet", {
    sectionId: w.ids.sec5A!,
  });
  w.ids.hw5B = await homework(
    "5B worksheet",
    { sectionId: w.ids.sec5B! },
    w.ctx.teacherB,
  );
  w.ids.hwBatch = await homework("Motion problems", { batchId: w.ids.evening });

  student = await login("bhavna.student@example.in", "student");
  await w.sql("update students set membership_id = $1 where id = $2", [
    student.membershipId,
    kids.bhavna!.studentId,
  ]);
  const { id: guardianId } = await createGuardian(db(), w.ctx.owner, {
    fullName: "Parent Chitra",
    phone: "90000 77777",
  });
  const { id: linkId } = await linkGuardian(db(), w.ctx.owner, {
    studentId: kids.chitra!.studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: true,
      mayReceiveMessages: true,
      permittedAccess: ["homework"],
    },
  });
  await verifyLink(db(), w.ctx.owner, linkId, "in_person");
  parent = await login("chitra.parent@example.in", "parent");
  await w.sql("update guardians set membership_id = $1 where id = $2", [
    parent.membershipId,
    guardianId,
  ]);
}, 180_000);
afterAll(async () => {
  await w?.close();
});

const status = (
  itemId: string,
  enrollmentId: string,
  extra: Record<string, string> = {},
) => ({
  itemId,
  enrollmentId,
  ...extra,
});

describe("Phase 69: homework statuses", () => {
  it("is off until the institute switches it on", async () => {
    await expect(
      recordWorkStatus(db(), w.ctx.teacherA, {
        ...status(w.ids.hw5A!, kids.aarav!.enrollmentId),
        status: "reviewed",
      }),
    ).rejects.toThrow();
    expect(
      await getLearningHistory(db(), w.ctx.teacherA, kids.aarav!.studentId),
    ).toBeNull();
    await setFeatureFlag(db(), w.ctx.owner, {
      key: "students.history",
      enabled: true,
    });
  });

  it("keeps each status its own; excused needs a reason and is not a failure", async () => {
    await recordWorkStatus(db(), w.ctx.teacherA, {
      ...status(w.ids.hw5A!, kids.aarav!.enrollmentId),
      status: "excused",
      excusedReason: "Unwell on Monday",
      comment: "Rest well.",
    });
    await expect(
      recordWorkStatus(db(), w.ctx.teacherA, {
        ...status(w.ids.hw5A!, kids.dev!.enrollmentId),
        status: "excused",
      }),
    ).rejects.toBeInstanceOf(ContinuityError);
    await recordWorkStatus(db(), w.ctx.teacherA, {
      ...status(w.ids.hw5A!, kids.bhavna!.enrollmentId),
      status: "demonstrated_difficulty",
      source: "teacher_observation",
      internalNote: "Struggled with unlike denominators",
    });
    const history = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.aarav!.studentId,
    ))!;
    const entry = history.entries.find((e) => e.itemId === w.ids.hw5A)!;
    expect(entry).toMatchObject({
      status: "excused",
      excusedReason: "Unwell on Monday",
      comment: "Rest well.",
    });
    const bhavna = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.bhavna!.studentId,
    ))!;
    expect(bhavna.entries.find((e) => e.itemId === w.ids.hw5A)).toMatchObject({
      status: "demonstrated_difficulty",
      source: "teacher_observation",
      internalNote: "Struggled with unlike denominators",
    });
  });

  it("shows homework nobody recorded as 'not recorded'", async () => {
    const chitra = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.chitra!.studentId,
    ))!;
    expect(chitra.entries.find((e) => e.itemId === w.ids.hw5A)!.status).toBe(
      "not_recorded",
    );
  });

  it("lets the student and the guardian hand work in; a teacher's decision stands; every change is kept", async () => {
    await handInMyHomework(db(), student, w.ids.hw5A!, "Done on page 12");
    let [row] = await w.sql<{
      status: string;
      source: string;
      version: number;
    }>(
      "select status, source, version from student_activity_records where enrollment_id = $1 and learning_item_id = $2",
      [kids.bhavna!.enrollmentId, w.ids.hw5A],
    );
    expect(row).toEqual({
      status: "submitted",
      source: "student_submitted",
      version: 2,
    });
    await handInChildHomework(
      db(),
      parent,
      kids.chitra!.studentId,
      w.ids.hw5A!,
      "",
    );
    await recordWorkStatus(db(), w.ctx.teacherA, {
      ...status(w.ids.hw5A!, kids.chitra!.enrollmentId),
      status: "reviewed",
      comment: "Neat work.",
      reason: "Checked in class",
    });
    [row] = await w.sql(
      "select status, source, version from student_activity_records where enrollment_id = $1 and learning_item_id = $2",
      [kids.chitra!.enrollmentId, w.ids.hw5A],
    );
    expect(row).toEqual({
      status: "reviewed",
      source: "guardian_submitted",
      version: 2,
    });
    await expect(
      handInChildHomework(
        db(),
        parent,
        kids.chitra!.studentId,
        w.ids.hw5A!,
        "again",
      ),
    ).rejects.toMatchObject({ code: "already_decided" });
    // Changing a status needs a reason.
    await expect(
      recordWorkStatus(db(), w.ctx.teacherA, {
        ...status(w.ids.hw5A!, kids.chitra!.enrollmentId),
        status: "not_attempted",
      }),
    ).rejects.toBeInstanceOf(ContinuityError);
    const versions = await w.sql<{ version: number; status: string }>(
      `select v.version, v.snapshot->>'status' as status from student_activity_record_versions v
       join student_activity_records r on r.id = v.record_id
       where r.enrollment_id = $1 order by v.version`,
      [kids.chitra!.enrollmentId],
    );
    expect(versions).toEqual([{ version: 1, status: "submitted" }]);
    // A parent cannot hand in for a child they are not linked to.
    await expect(
      handInChildHomework(db(), parent, kids.aarav!.studentId, w.ids.hw5A!, ""),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("scopes by enrollment: a section's homework is not another section's, a batch's not a class's", async () => {
    await expect(
      recordWorkStatus(db(), w.ctx.teacherA, {
        ...status(w.ids.hw5A!, kids.dev!.enrollmentId),
        status: "reviewed",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      recordWorkStatus(db(), w.ctx.teacherB, {
        ...status(w.ids.hw5A!, kids.aarav!.enrollmentId),
        status: "reviewed",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await recordWorkStatus(db(), w.ctx.teacherA, {
      ...status(w.ids.hwBatch!, kids.esha!.enrollmentId),
      status: "pending",
    });
    const esha = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.esha!.studentId,
    ))!;
    expect(esha.entries.map((e) => e.itemId).filter(Boolean)).toEqual([
      w.ids.hwBatch,
    ]);
    expect(esha.entries[0]!.status).toBe("pending");
    const aarav = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.aarav!.studentId,
    ))!;
    const items = aarav.entries.map((e) => e.itemId).filter(Boolean);
    expect(items).toContain(w.ids.hw5A);
    expect(items).not.toContain(w.ids.hwBatch);
    expect(items).not.toContain(w.ids.hw5B);
  });

  it("gives the teacher the class's sheet with each status; not another teacher", async () => {
    const sheet = (await getWorkSheet(db(), w.ctx.teacherA, w.ids.hw5A!))!;
    expect(sheet.map((r) => [r.fullName, r.status])).toEqual([
      ["Aarav Kumarswamy", "excused"],
      ["Bhavna Rao", "submitted"],
      ["Chitra Menon", "reviewed"],
    ]);
    expect(await getWorkSheet(db(), w.ctx.teacherB, w.ids.hw5A!)).toBeNull();
    expect(await getWorkSheet(db(), w.ctx.ownerBeta, w.ids.hw5A!)).toBeNull();
    expect(
      (await getWorkSheet(db(), w.ctx.coordinator, w.ids.hw5A!))!,
    ).toHaveLength(3);
  });

  it("the database keeps records and their versions", async () => {
    await expect(
      w.sql("delete from student_activity_records where enrollment_id = $1", [
        kids.aarav!.enrollmentId,
      ]),
    ).rejects.toMatchObject({ constraint: "student_activity_records_kept" });
    await expect(
      w.sql("delete from student_activity_record_versions"),
    ).rejects.toMatchObject({
      constraint: "student_activity_record_versions_append_only",
    });
    await expect(
      w.sql(
        "update student_activity_records set enrollment_id = $1 where enrollment_id = $2",
        [kids.dev!.enrollmentId, kids.aarav!.enrollmentId],
      ),
    ).rejects.toMatchObject({
      constraint: "student_activity_records_identity_frozen",
    });
  });
});

describe("Phase 69: the learning history", () => {
  it("only for the member's groups; reviewers for their branches; never another institute; every look audited", async () => {
    expect(
      await getLearningHistory(db(), w.ctx.teacherB, kids.aarav!.studentId),
    ).toBeNull();
    expect(
      await getLearningHistory(db(), w.ctx.teacherC, kids.aarav!.studentId),
    ).toBeNull();
    expect(
      await getLearningHistory(
        db(),
        w.ctx.coordinatorSouth,
        kids.aarav!.studentId,
      ),
    ).toBeNull();
    expect(
      await getLearningHistory(db(), w.ctx.accountant, kids.aarav!.studentId),
    ).toBeNull();
    expect(
      await getLearningHistory(db(), w.ctx.ownerBeta, kids.aarav!.studentId),
    ).toBeNull();
    expect(
      await getLearningHistory(db(), w.ctx.principal, kids.aarav!.studentId),
    ).not.toBeNull();
    expect(
      await getLearningHistory(db(), w.ctx.coordinator, kids.aarav!.studentId),
    ).not.toBeNull();
    const audits = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'students.learning_history_viewed' and resource_id = $1",
      [kids.aarav!.studentId],
    );
    expect(audits[0]!.n).toBeGreaterThanOrEqual(3);
  });

  it("shows what was recorded since the previous class of the subject", async () => {
    const since = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.aarav!.studentId,
      {
        subjectId: w.ids.maths,
        since: "last_class",
      },
    ))!;
    expect(since.since).toEqual({ lessonOn: shiftDay(w.today, -2) });
    expect(since.from).toBe(shiftDay(w.today, -2));
    const lessons = since.entries
      .filter((e) => e.kind === "lesson")
      .map((e) => e.title);
    expect(lessons).toEqual(["Comparing fractions"]);
  });

  it("corrections keep the earlier observation in the history", async () => {
    const concept = (
      await w.sql<{ id: string }>(
        "select id from concepts where tenant_id = $1 limit 1",
        [w.ids.alpha],
      )
    )[0]!.id;
    const { id } = await recordObservation(db(), w.ctx.teacherA, {
      groupKey: `section:${w.ids.sec5A}`,
      enrollmentId: kids.aarav!.enrollmentId,
      conceptId: concept,
      observedOn: w.today,
      note: "Compared 2/3 and 3/4 by drawing",
      context: "worked on paper",
    });
    await expect(
      correctObservation(db(), w.ctx.teacherB, {
        groupKey: `section:${w.ids.sec5A}`,
        observationId: id,
        note: "x",
        reason: "Wrong",
      }),
    ).rejects.toThrow();
    await correctObservation(db(), w.ctx.teacherA, {
      groupKey: `section:${w.ids.sec5A}`,
      observationId: id,
      note: "Compared 2/3 and 3/4 by drawing strips, with a hint",
      context: "worked on paper",
      reason: "Forgot the hint",
    });
    const history = (await getLearningHistory(
      db(),
      w.ctx.teacherA,
      kids.aarav!.studentId,
    ))!;
    const observations = history.entries.filter(
      (e) => e.kind === "observation",
    );
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      title: "Compared 2/3 and 3/4 by drawing strips, with a hint",
      context: "worked on paper",
      corrects: [
        {
          note: "Compared 2/3 and 3/4 by drawing",
          reason: "Corrected: Forgot the hint",
        },
      ],
      withdrawn: null,
    });
  });

  it("families see only their own child's, without staff notes, lessons or observations", async () => {
    const own = (await myLearningHistory(db(), student))!;
    expect(own.student.id).toBe(kids.bhavna!.studentId);
    const text = JSON.stringify(own);
    expect(text).not.toContain("Struggled with unlike denominators");
    expect(text).not.toContain("internalNote");
    expect(
      own.entries.some((e) => e.kind === "lesson" || e.kind === "observation"),
    ).toBe(false);
    expect(own.entries.find((e) => e.itemId === w.ids.hw5A)!.status).toBe(
      "submitted",
    );
    const child = (await myChildLearningHistory(
      db(),
      parent,
      kids.chitra!.studentId,
    ))!;
    expect(child.entries.find((e) => e.itemId === w.ids.hw5A)).toMatchObject({
      status: "reviewed",
      comment: "Neat work.",
    });
    expect(
      await myChildLearningHistory(db(), parent, kids.aarav!.studentId),
    ).toBeNull();
    expect(
      await familyLearningHistory(db(), w.ids.beta!, kids.aarav!.studentId),
    ).toBeNull();
  });
});
