import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
} from "@/modules/academics-coaching";
import {
  createAcademicYear,
  createSchoolClass,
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
import {
  openAttendanceSession,
  saveAttendanceDraft,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import {
  addDemoGradeScale,
  addPaper,
  archiveExamination,
  createExamination,
} from "@/modules/examinations";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import { createProgram, offerProgramAtBranch } from "@/modules/organisation";
import { myAttendance, myUpcomingExams } from "@/modules/student-portal";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 98 (ADR-0055, points 5 and 6): a student sees the upcoming exams of their own class, year and batches only;
 * their own attendance percent only while the owner has it switched on, from submitted registers only.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };
const FLAG = "students.own_attendance" as const;
let aarav: AccessContext;
let bhavna: AccessContext;
let evening: AccessContext;
const enrollment: Record<string, string> = {};

async function login(email: string, enrollmentId: string) {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  const member = { tenantId: w.ids.alpha!, userId: user!.id };
  await grantMembershipUnchecked(db(), member, script);
  await assignRoleUnchecked(db(), { ...member, roleKey: "student" }, script);
  const result = await resolveAccess(db(), member);
  if (!result.ok) throw new Error("no access");
  await w.sql(
    "update students set membership_id = $1 where id = (select student_id from student_enrollments where id = $2)",
    [result.context.membershipId, enrollmentId],
  );
  return result.context;
}

async function enrol(name: string, pair: string) {
  const o = w.ctx.owner;
  const { id } = await createApplication(db(), o, {
    applicantName: name,
    dateOfBirth: "2015-03-02",
    guardianName: `Guardian ${name}`,
    guardianPhone: "90000 54321",
  });
  await confirmNewStudent(db(), o, id);
  await selectBranchProgram(db(), o, id, pair);
  await submitApplication(db(), o, id);
  await approveApplication(db(), o, id);
  return (await activateApplication(db(), o, id)).enrollmentId;
}

/** One register of 5A today: Aarav's mark, with Bhavna always absent. */
async function register(label: string, status: string, submit = true) {
  const { id } = await openAttendanceSession(db(), w.ctx.teacherA, {
    group: { sectionId: w.ids.sec5A! },
    date: w.today,
    label,
  });
  const marks = [
    { enrollmentId: enrollment.aarav!, status: status as "present" },
    { enrollmentId: enrollment.bhavna!, status: "absent" as const },
  ];
  if (submit) await submitAttendanceSession(db(), w.ctx.teacherA, id, marks);
  else await saveAttendanceDraft(db(), w.ctx.teacherA, id, marks);
  return id;
}

beforeAll(async () => {
  w = await educationWorld("p98");
  const o = w.ctx.owner;
  enrollment.aarav = w.ids.enrollmentA!;
  enrollment.bhavna = await enrol("Bhavna Rao", w.ids.pNorth!);
  await placeEnrollmentInSection(db(), o, {
    enrollmentId: enrollment.bhavna,
    sectionId: w.ids.sec5A!,
  });

  const program = await createProgram(db(), o, {
    code: "coaching",
    name: "Coaching",
    academicModel: "coaching",
  });
  const pair = (
    await offerProgramAtBranch(db(), o, {
      branchId: w.ids.north!,
      programId: program.id,
    })
  ).id;
  await createSubject(db(), o, { branchProgramId: pair, name: "Physics" });
  const course = await createCourse(db(), o, {
    branchProgramId: pair,
    name: "Foundation",
  });
  for (const name of ["Evening", "Morning"])
    w.ids[name] = (
      await createBatch(db(), o, {
        courseId: course.id,
        name,
        slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
      })
    ).id;
  enrollment.esha = await enrol("Esha Iyer", pair);
  await assignEnrollmentToBatch(db(), o, {
    enrollmentId: enrollment.esha,
    batchId: w.ids.Evening!,
  });
  aarav = await login("aarav@example.in", enrollment.aarav);
  bhavna = await login("bhavna@example.in", enrollment.bhavna);
  evening = await login("esha@example.in", enrollment.esha);
}, 180_000);

afterAll(() => w?.close());

describe("Phase 98: upcoming exams", () => {
  it("shows my own class, year and batches, with papers still to come; nothing of anyone else's", async () => {
    const o = w.ctx.owner;
    const scale = (await addDemoGradeScale(db(), o)).id;
    const otherYear = await createAcademicYear(db(), o, {
      name: "Next year",
      startsOn: shiftDay(w.today, 201),
      endsOn: shiftDay(w.today, 400),
    });
    const class6 = await createSchoolClass(db(), o, {
      branchProgramId: w.ids.pNorth!,
      name: "Class 6",
    });
    const school = async (name: string, more: Record<string, string> = {}) =>
      (
        await createExamination(db(), o, {
          kind: "school",
          category: "unit_test",
          name,
          classId: w.ids.class5!,
          academicYearId: w.ids.year!,
          gradeScaleId: scale,
          startsOn: shiftDay(w.today, 5),
          endsOn: shiftDay(w.today, 9),
          ...more,
        })
      ).id;
    const mine = await school("My unit test");
    for (const [subjectId, day] of [
      [w.ids.science!, 7],
      [w.ids.maths!, 5],
    ] as const)
      await addPaper(db(), o, mine, {
        subjectId,
        maxMarks: "50",
        passMarks: "",
        heldOn: shiftDay(w.today, day),
      });
    await school("Class 6 test", { classId: class6.id });
    await school("Next year's test", { academicYearId: otherYear.id });
    await school("Old test", {
      startsOn: shiftDay(w.today, -9),
      endsOn: shiftDay(w.today, -1),
    });
    await archiveExamination(db(), o, await school("Archived test"));
    for (const batch of ["Evening", "Morning"])
      await createExamination(db(), o, {
        kind: "coaching",
        category: "mock_test",
        name: `${batch} mock`,
        batchId: w.ids[batch]!,
        gradeScaleId: scale,
        startsOn: shiftDay(w.today, 3),
        endsOn: "",
      });

    expect(await myUpcomingExams(db(), aarav)).toEqual([
      {
        name: "My unit test",
        groupName: "Class 5",
        from: shiftDay(w.today, 5),
        to: shiftDay(w.today, 7),
        papers: [
          { day: shiftDay(w.today, 5), subjectName: "Mathematics" },
          { day: shiftDay(w.today, 7), subjectName: "Science" },
        ],
      },
    ]);
    expect((await myUpcomingExams(db(), evening))!.map((e) => e.name)).toEqual([
      "Evening mock",
    ]);
  });

  it("is only for a signed-in student", async () => {
    for (const read of [myUpcomingExams, myAttendance]) {
      await expect(read(db(), w.ctx.teacherA)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
      // An owner may open the portal but is no student, so there is nothing to show.
      expect(await read(db(), w.ctx.owner)).toBeNull();
      expect(await read(db(), w.ctx.ownerBeta)).toBeNull();
    }
  });
});

describe("Phase 98: own attendance percent", () => {
  it("is off until the owner switches it on, and only the owner may", async () => {
    await register("P1", "present");
    expect(await myAttendance(db(), aarav)).toBeNull();
    for (const context of [aarav, w.ctx.teacherA, w.ctx.principal])
      await expect(
        setFeatureFlag(db(), context, { key: FLAG, enabled: true }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    // Another institute's switch does nothing here.
    await setFeatureFlag(db(), w.ctx.ownerBeta, { key: FLAG, enabled: true });
    expect(await myAttendance(db(), aarav)).toBeNull();
  });

  it("counts my own marks in submitted registers of the last 60 days; drafts, old days and others do not", async () => {
    await register("P2", "late");
    await register("P3", "absent");
    await register("P4", "leave");
    await register("Draft", "absent", false);
    const old = await register("Old", "absent");
    // A submitted register is frozen, so the test moves it back in time without the triggers.
    await w.asOwner(
      `set session_replication_role = replica;
       update attendance_sessions set session_date = session_date - 60 where id = '${old}';
       set session_replication_role = default;`,
    );
    await w.enable(FLAG);
    expect(await myAttendance(db(), aarav)).toEqual({
      days: 60,
      enrollments: [{ programName: "School", percent: 50 }],
    });
    expect((await myAttendance(db(), bhavna))!.enrollments).toEqual([
      { programName: "School", percent: 0 },
    ]);
    // Nothing marked yet: no number, not 0%.
    expect((await myAttendance(db(), evening))!.enrollments).toEqual([]);
  });

  it("disappears at once when the owner switches it off", async () => {
    await setFeatureFlag(db(), w.ctx.owner, { key: FLAG, enabled: false });
    expect(await myAttendance(db(), aarav)).toBeNull();
  });
});
