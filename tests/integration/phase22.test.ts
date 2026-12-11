import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
import {
  createBatch,
  createCourse,
  linkSubjectToCourse,
} from "@/modules/academics-coaching";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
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
  DEMO_GRADE_SCALE,
  ExaminationHasMarksError,
  ExaminationNotFoundError,
  ExamTargetUnavailableError,
  PaperExistsError,
  addDemoGradeScale,
  addPaper,
  archiveExamination,
  createExamination,
  createGradeScale,
  getExamination,
  listExaminations,
  listGradeScales,
  removePaper,
  updateExamination,
  updatePaper,
} from "@/modules/examinations";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";

/**
 * Phase 22 acceptance tests on a real, throwaway PostgreSQL database: grade scales and examination setup (22A.1),
 * marks entry and calculation (22A.2), states, separate approver and corrections (22B.1).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p22_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const testEnv = {
  ...process.env,
  DATABASE_URL: testUrl,
  APP_ENV: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv;

let handle: DbHandle;
const script = { userId: null, source: "script" as const };
const ids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext; // manage, approve, publish; all branches
let coordinatorNorth: AccessContext; // manage, approve; north only
let teacherA: AccessContext; // maths in 5A, physics in the evening batch, class teacher of 5B
let teacherB: AccessContext; // maths in 5B
let accountant: AccessContext; // no exam permission
let TODAY: string;

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  return row!.id;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

let child = 0;
async function enrol(pairId: string, context = owner) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: `Phase22 Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Phase22 Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, context, id);
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  const { enrollmentId } = await activateApplication(handle.db, context, id);
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

async function teacher(
  email: string,
  name: string,
  assignments: {
    kind: "class_teacher" | "subject_teacher";
    sectionId?: string;
    batchId?: string;
    subjectId?: string;
  }[],
) {
  const context = await contextOf(
    await member(ids.alpha, email, "teacher"),
    ids.alpha,
  );
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName: name,
    homeBranchId: ids.north,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, staffId, context.membershipId);
  for (const pair of [ids.pNorthSchool, ids.pNorthCoaching]) {
    await assignStaffToBranchProgram(handle.db, owner, {
      staffId,
      branchProgramId: pair!,
      startsOn: shiftDay(TODAY, -90),
    });
  }
  for (const a of assignments) {
    await assignTeacher(handle.db, owner, {
      staffId,
      ...a,
      startsOn: shiftDay(TODAY, -60),
    });
  }
  return context;
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 8 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlphaId = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlphaId },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  owner = await contextOf(ownerAlphaId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  TODAY = await institutionToday(handle.db, ids.alpha);

  const branch = async (code: string, name: string) =>
    (await createBranch(handle.db, owner, { code, name })).id;
  ids.north = await branch("north", "North");
  ids.south = await branch("south", "South");
  ids.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  const offer = async (branchId: string, programId: string) =>
    (await offerProgramAtBranch(handle.db, owner, { branchId, programId })).id;
  ids.pNorthSchool = await offer(ids.north, ids.school);
  ids.pSouthSchool = await offer(ids.south, ids.school);
  ids.pNorthCoaching = await offer(ids.north, ids.coaching);
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  const schoolClass = async (pair: string, name: string) =>
    (await createSchoolClass(handle.db, owner, { branchProgramId: pair, name }))
      .id;
  ids.class5North = await schoolClass(ids.pNorthSchool, "Class 5");
  ids.class5South = await schoolClass(ids.pSouthSchool, "Class 5");
  const section = async (classId: string, name: string) =>
    (
      await createSchoolSection(handle.db, owner, {
        classId,
        academicYearId: ids.year,
        name,
      })
    ).id;
  ids.sec5A = await section(ids.class5North, "A");
  ids.sec5B = await section(ids.class5North, "B");
  ids.secSouth = await section(ids.class5South, "A");
  const subject = async (pair: string, name: string) =>
    (await createSubject(handle.db, owner, { branchProgramId: pair, name })).id;
  ids.maths = await subject(ids.pNorthSchool, "Mathematics");
  ids.science = await subject(ids.pNorthSchool, "Science");
  ids.mathsSouth = await subject(ids.pSouthSchool, "Mathematics");
  ids.physics = await subject(ids.pNorthCoaching, "Physics");
  ids.chemistry = await subject(ids.pNorthCoaching, "Chemistry");
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "JEE Foundation",
    })
  ).id;
  await linkSubjectToCourse(handle.db, owner, ids.course, ids.physics);
  ids.evening = (
    await createBatch(handle.db, owner, {
      courseId: ids.course,
      name: "Evening",
      slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
    })
  ).id;

  principal = await contextOf(
    await member(ids.alpha, "principal@example.in", "principal"),
    ids.alpha,
  );
  const coordinatorId = await member(
    ids.alpha,
    "coord-north@example.in",
    "branch_coordinator",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.north] },
    script,
  );
  coordinatorNorth = await contextOf(coordinatorId, ids.alpha);
  accountant = await contextOf(
    await member(ids.alpha, "accounts@example.in", "accountant"),
    ids.alpha,
  );
  teacherA = await teacher("teacher-a@example.in", "Teacher A", [
    { kind: "subject_teacher", sectionId: ids.sec5A, subjectId: ids.maths },
    { kind: "subject_teacher", batchId: ids.evening, subjectId: ids.physics },
    { kind: "class_teacher", sectionId: ids.sec5B },
  ]);
  teacherB = await teacher("teacher-b@example.in", "Teacher B", [
    { kind: "subject_teacher", sectionId: ids.sec5B, subjectId: ids.maths },
  ]);
  ids.scale = (await addDemoGradeScale(handle.db, owner)).id;
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

let examCount = 0;
async function schoolExam(context = owner, classId = ids.class5North) {
  return (
    await createExamination(handle.db, context, {
      kind: "school",
      category: "unit_test",
      name: `Unit test ${++examCount}`,
      classId,
      academicYearId: ids.year,
      gradeScaleId: ids.scale,
      startsOn: TODAY,
      endsOn: TODAY,
    })
  ).id;
}

describe("grade scales and examination setup (22A.1)", () => {
  it("adds the demo scale once, marked demo, highest band first", async () => {
    expect((await addDemoGradeScale(handle.db, owner)).id).toBe(ids.scale);
    const [scale] = (await listGradeScales(handle.db, owner)).filter(
      (s) => s.id === ids.scale,
    );
    expect(scale?.isDemo).toBe(true);
    expect(scale?.passPercent).toBe("33.00");
    expect(scale?.bands.map((b) => b.grade)).toEqual(
      DEMO_GRADE_SCALE.bands.map((b) => b.grade),
    );
    await expect(listGradeScales(handle.db, accountant)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("refuses scales without a 0% grade or with repeated grades, and teachers", async () => {
    const bad = [
      {
        name: "No zero",
        passPercent: "40",
        bands: [
          { minPercent: "50", grade: "P" },
          { minPercent: "10", grade: "F" },
        ],
      },
      {
        name: "Twice",
        passPercent: "40",
        bands: [
          { minPercent: "50", grade: "P" },
          { minPercent: "0", grade: "p" },
        ],
      },
      {
        name: "Over",
        passPercent: "140",
        bands: [
          { minPercent: "50", grade: "P" },
          { minPercent: "0", grade: "F" },
        ],
      },
    ];
    for (const input of bad)
      await expect(
        createGradeScale(handle.db, owner, input),
      ).rejects.toBeInstanceOf(ZodError);
    await expect(
      createGradeScale(handle.db, teacherA, {
        name: "Teacher scale",
        passPercent: "40",
        bands: [
          { minPercent: "50", grade: "P" },
          { minPercent: "0", grade: "F" },
        ],
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("freezes a scale's bands and pass percentage once an examination uses it", async () => {
    const { id } = await createGradeScale(handle.db, owner, {
      name: "Pass or fail",
      passPercent: "40",
      bands: [
        { minPercent: "40", grade: "P" },
        { minPercent: "0", grade: "F" },
      ],
    });
    // Unused: bands may still be added.
    await sql(
      "insert into grade_scale_bands (tenant_id, scale_id, min_percent, grade) values ($1, $2, 75, 'D')",
      [ids.alpha, id],
    );
    await createExamination(handle.db, owner, {
      kind: "school",
      category: "term",
      name: "Uses pass or fail",
      classId: ids.class5North,
      academicYearId: ids.year,
      gradeScaleId: id,
    });
    await expect(
      sql(
        "insert into grade_scale_bands (tenant_id, scale_id, min_percent, grade) values ($1, $2, 90, 'X')",
        [ids.alpha, id],
      ),
    ).rejects.toMatchObject({ constraint: "grade_scale_bands_frozen" });
    await expect(
      sql("delete from grade_scale_bands where scale_id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "grade_scale_bands_frozen" });
    await expect(
      sql("update grade_scales set pass_percent = 50 where id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "grade_scales_in_use_frozen" });
  });

  it("sets up a school exam for a class and a coaching test for a batch, each with its own format", async () => {
    const school = await schoolExam();
    const coaching = (
      await createExamination(handle.db, owner, {
        kind: "coaching",
        category: "mock_test",
        name: "Mock 1",
        batchId: ids.evening,
        gradeScaleId: ids.scale,
      })
    ).id;
    await addPaper(handle.db, owner, school, {
      subjectId: ids.maths,
      maxMarks: "50",
      passMarks: "",
      heldOn: TODAY,
    });
    await addPaper(handle.db, owner, school, {
      subjectId: ids.science,
      maxMarks: "80",
      passMarks: "30",
    });
    await addPaper(handle.db, owner, coaching, {
      subjectId: ids.physics,
      maxMarks: "120",
    });
    const detail = await getExamination(handle.db, owner, school);
    expect(detail.groupLabel).toBe("Class 5 · Current year");
    expect(
      detail.papers.map((p) => [p.subjectName, p.maxMarks, p.passMarks]),
    ).toEqual([
      ["Mathematics", "50.00", null],
      ["Science", "80.00", "30.00"],
    ]);
    expect((await getExamination(handle.db, owner, coaching)).groupLabel).toBe(
      "JEE Foundation · Evening",
    );
    // A coaching category on a school exam, and the reverse.
    await expect(
      createExamination(handle.db, owner, {
        kind: "school",
        category: "mock_test",
        name: "Wrong",
        classId: ids.class5North,
        academicYearId: ids.year,
        gradeScaleId: ids.scale,
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      sql("update examinations set category = 'term' where id = $1", [
        coaching,
      ]),
    ).rejects.toMatchObject({ constraint: "examinations_shape" });
    await expect(
      sql("update examinations set class_id = $2 where id = $1", [
        school,
        ids.class5South,
      ]),
    ).rejects.toMatchObject({ constraint: "examinations_identity_frozen" });
    await expect(
      sql("delete from examinations where id = $1", [school]),
    ).rejects.toMatchObject({
      constraint: "examinations_never_deleted",
    });
  });

  it("papers only use the examination's own subjects, once each", async () => {
    const school = await schoolExam();
    await addPaper(handle.db, owner, school, {
      subjectId: ids.maths,
      maxMarks: "50",
    });
    await expect(
      addPaper(handle.db, owner, school, {
        subjectId: ids.maths,
        maxMarks: "40",
      }),
    ).rejects.toBeInstanceOf(PaperExistsError);
    for (const subjectId of [ids.physics, ids.mathsSouth])
      await expect(
        addPaper(handle.db, owner, school, {
          subjectId: subjectId!,
          maxMarks: "50",
        }),
      ).rejects.toBeInstanceOf(ExamTargetUnavailableError);
    const coaching = (
      await createExamination(handle.db, owner, {
        kind: "coaching",
        category: "chapter_test",
        name: "Chapter 1",
        batchId: ids.evening,
        gradeScaleId: ids.scale,
      })
    ).id;
    // Chemistry is a coaching subject but not one of this course's subjects.
    await expect(
      addPaper(handle.db, owner, coaching, {
        subjectId: ids.chemistry,
        maxMarks: "50",
      }),
    ).rejects.toBeInstanceOf(ExamTargetUnavailableError);
    await expect(
      addPaper(handle.db, owner, school, {
        subjectId: ids.science,
        maxMarks: "50",
        passMarks: "60",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    const detail = await getExamination(handle.db, owner, school);
    const maths = detail.papers[0]!;
    await updatePaper(handle.db, owner, maths.id, {
      maxMarks: "60",
      passMarks: "20",
      heldOn: TODAY,
    });
    expect(
      (await getExamination(handle.db, owner, school)).papers[0],
    ).toMatchObject({ maxMarks: "60.00", passMarks: "20.00" });
    await removePaper(handle.db, owner, maths.id);
    expect(
      (await getExamination(handle.db, owner, school)).papers,
    ).toHaveLength(0);
  });

  it("keeps examinations within the person's branches and institute", async () => {
    const north = await schoolExam(coordinatorNorth);
    const south = await schoolExam(owner, ids.class5South);
    await expect(
      schoolExam(coordinatorNorth, ids.class5South),
    ).rejects.toBeInstanceOf(ExamTargetUnavailableError);
    const seen = (await listExaminations(handle.db, coordinatorNorth)).map(
      (e) => e.id,
    );
    expect(seen).toContain(north);
    expect(seen).not.toContain(south);
    await expect(
      getExamination(handle.db, coordinatorNorth, south),
    ).rejects.toBeInstanceOf(ExaminationNotFoundError);
    await expect(
      getExamination(handle.db, ownerBeta, north),
    ).rejects.toBeInstanceOf(ExaminationNotFoundError);
    expect(await listExaminations(handle.db, ownerBeta)).toEqual([]);
    await expect(
      getExamination(handle.db, owner, "not-an-id"),
    ).rejects.toBeInstanceOf(ExaminationNotFoundError);
    // Teachers open exams only through their own papers; accountants not at all.
    expect(await listExaminations(handle.db, teacherA)).toEqual([]);
    await expect(
      getExamination(handle.db, teacherA, north),
    ).rejects.toBeInstanceOf(ExaminationNotFoundError);
    await expect(
      listExaminations(handle.db, accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(schoolExam(teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      addPaper(handle.db, coordinatorNorth, south, {
        subjectId: ids.mathsSouth,
        maxMarks: "50",
      }),
    ).rejects.toBeInstanceOf(ExaminationNotFoundError);
  });

  it("edits, archives and audits examinations", async () => {
    const id = await schoolExam();
    await updateExamination(handle.db, owner, id, {
      category: "half_yearly",
      name: "Half-yearly",
      gradeScaleId: ids.scale,
      startsOn: TODAY,
      endsOn: shiftDay(TODAY, 5),
    });
    expect(await getExamination(handle.db, owner, id)).toMatchObject({
      category: "half_yearly",
      name: "Half-yearly",
    });
    await expect(
      updateExamination(handle.db, owner, id, {
        category: "mock_test",
        name: "x",
        gradeScaleId: ids.scale,
        startsOn: "",
        endsOn: "",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await archiveExamination(handle.db, owner, id);
    expect(
      (await listExaminations(handle.db, owner)).map((e) => e.id),
    ).not.toContain(id);
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "examination.created",
      "examination.updated",
      "examination.archived",
    ]);
    expect(ExaminationHasMarksError).toBeDefined();
  });
});
