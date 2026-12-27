import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
import {
  assignEnrollmentToBatch,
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
  MarkSheetStateError,
  MarkSheetUnavailableError,
  MarksOverMaximumError,
  PaperExistsError,
  SelfApprovalError,
  MarksIncompleteError,
  approveMarkSheet,
  correctMark,
  getExamResults,
  getMarkSheet,
  listReviewQueue,
  listSheetCorrections,
  publishMarkSheet,
  submitMarkSheet,
  listMyPapers,
  listPaperSheets,
  openMarkSheet,
  saveDraftMarks,
  addDemoGradeScale,
  addPaper,
  archiveExamination,
  createExamination,
  createGradeScale,
  getExamination,
  listExamSetupOptions,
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
import { templateClause } from "./template-db";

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
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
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

  it("lists the classes and batches an exam can be set for (the new-exam form)", async () => {
    const options = await listExamSetupOptions(handle.db, owner);
    const batch = options.batches.find((b) => b.value === ids.evening);
    expect(batch?.label).toMatch(/ · .+ \(.+\)$/);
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

// ---------------------------------------------------------------- 22A.2

const pupils = {} as Record<string, string>;
const papers = {} as Record<string, string>;

async function marksFixture() {
  if (papers.maths) return;
  for (const [key, sectionId] of [
    ["a1", ids.sec5A],
    ["a2", ids.sec5A],
    ["a3", ids.sec5A],
    ["b1", ids.sec5B],
  ] as const) {
    const { enrollmentId } = await enrol(ids.pNorthSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId,
    });
    pupils[key] = enrollmentId;
  }
  for (const key of ["c1", "c2"]) {
    const { enrollmentId } = await enrol(ids.pNorthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId,
      batchId: ids.evening,
    });
    pupils[key] = enrollmentId;
  }
  ids.marksExam = await schoolExam();
  papers.maths = (
    await addPaper(handle.db, owner, ids.marksExam, {
      subjectId: ids.maths,
      maxMarks: "50",
    })
  ).id;
  papers.science = (
    await addPaper(handle.db, owner, ids.marksExam, {
      subjectId: ids.science,
      maxMarks: "100",
      passMarks: "40",
    })
  ).id;
  ids.test = (
    await createExamination(handle.db, owner, {
      kind: "coaching",
      category: "weekly_test",
      name: "Weekly physics",
      batchId: ids.evening,
      gradeScaleId: ids.scale,
      startsOn: "",
      endsOn: "",
    })
  ).id;
  papers.physics = (
    await addPaper(handle.db, owner, ids.test, {
      subjectId: ids.physics,
      maxMarks: "80",
    })
  ).id;
}

describe("marks entry and calculation (22A.2)", () => {
  beforeAll(marksFixture, 120_000);

  it("lists only the papers of the subjects a teacher is assigned", async () => {
    const mine = await listMyPapers(handle.db, teacherA);
    const keys = mine.map((p) => `${p.paperId}|${p.groupKey}`);
    expect(keys).toContain(`${papers.maths}|section:${ids.sec5A}`);
    expect(keys).toContain(`${papers.physics}|batch:${ids.evening}`);
    // Not science (not assigned), not maths in 5B (only class teacher there).
    expect(keys.some((k) => k.startsWith(papers.science!))).toBe(false);
    expect(keys).not.toContain(`${papers.maths}|section:${ids.sec5B}`);
    expect(
      (await listMyPapers(handle.db, teacherB))
        .filter((p) => p.paperId === papers.maths)
        .map((p) => p.groupKey),
    ).toEqual([`section:${ids.sec5B}`]);
    expect(await listMyPapers(handle.db, accountant)).toEqual([]);
  });

  it("opens a sheet only for the subject teacher of that section or batch", async () => {
    const opened = await openMarkSheet(handle.db, teacherA, papers.maths!, {
      sectionId: ids.sec5A,
    });
    expect(opened.created).toBe(true);
    expect(
      await openMarkSheet(handle.db, teacherA, papers.maths!, {
        sectionId: ids.sec5A,
      }),
    ).toEqual({ id: opened.id, created: false });
    ids.sheetMaths5A = opened.id;
    const refused = [
      () =>
        openMarkSheet(handle.db, teacherA, papers.science!, {
          sectionId: ids.sec5A,
        }),
      () =>
        openMarkSheet(handle.db, teacherA, papers.maths!, {
          sectionId: ids.sec5B,
        }), // class teacher is not enough
      () =>
        openMarkSheet(handle.db, teacherB, papers.maths!, {
          sectionId: ids.sec5A,
        }),
      () =>
        openMarkSheet(handle.db, owner, papers.maths!, {
          sectionId: ids.sec5A,
        }), // owner has no teaching assignment
      () =>
        openMarkSheet(handle.db, teacherA, papers.maths!, {
          sectionId: ids.secSouth,
        }), // not the examination's class
      () =>
        openMarkSheet(handle.db, teacherA, papers.maths!, {
          batchId: ids.evening,
        }),
      () =>
        openMarkSheet(handle.db, teacherA, "not-a-uuid", {
          sectionId: ids.sec5A,
        }),
    ];
    for (const attempt of refused)
      await expect(attempt()).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    await expect(
      openMarkSheet(handle.db, accountant, papers.maths!, {
        sectionId: ids.sec5A,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    ids.sheetPhysics = (
      await openMarkSheet(handle.db, teacherA, papers.physics!, {
        batchId: ids.evening,
      })
    ).id;
    ids.sheetMaths5B = (
      await openMarkSheet(handle.db, teacherB, papers.maths!, {
        sectionId: ids.sec5B,
      })
    ).id;
  });

  it("stores absent apart from zero and calculates percentage, grade and pass", async () => {
    await saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
      { enrollmentId: pupils.a1!, absent: false, marks: "45.5" },
      { enrollmentId: pupils.a2!, absent: true, marks: null },
      { enrollmentId: pupils.a3!, absent: false, marks: "0" },
    ]);
    const rows = await sql<{
      enrollment_id: string;
      absent: boolean;
      marks_obtained: string | null;
    }>(
      "select enrollment_id, absent, marks_obtained from marks where mark_sheet_id = $1",
      [ids.sheetMaths5A],
    );
    const by = new Map(rows.map((r) => [r.enrollment_id, r]));
    expect(by.get(pupils.a2!)).toMatchObject({
      absent: true,
      marks_obtained: null,
    });
    expect(by.get(pupils.a3!)).toMatchObject({
      absent: false,
      marks_obtained: "0.00",
    });
    const view = await getMarkSheet(handle.db, teacherA, ids.sheetMaths5A!);
    expect(view?.canEnter).toBe(true);
    expect(view?.entered).toBe(3);
    const ev = new Map(view!.lines.map((l) => [l.enrollmentId, l.evaluation]));
    // 45.5 / 50 = 91% → A1 (boundary); absent → AB; 0 → E, failed.
    expect(ev.get(pupils.a1!)).toMatchObject({
      percent: "91",
      grade: "A1",
      passed: true,
    });
    expect(ev.get(pupils.a2!)).toEqual({
      state: "absent",
      grade: "AB",
      passed: false,
    });
    expect(ev.get(pupils.a3!)).toMatchObject({ grade: "E", passed: false });
    // Clearing a box removes the draft mark.
    await saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
      { enrollmentId: pupils.a3!, absent: false, marks: "" },
    ]);
    const again = await getMarkSheet(handle.db, teacherA, ids.sheetMaths5A!);
    expect(again?.entered).toBe(2);
  });

  it("refuses marks over the maximum, students not on the sheet and other teachers", async () => {
    await expect(
      saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
        { enrollmentId: pupils.a1!, absent: false, marks: "50.5" },
      ]),
    ).rejects.toBeInstanceOf(MarksOverMaximumError);
    await expect(
      saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
        { enrollmentId: pupils.b1!, absent: false, marks: "10" },
      ]),
    ).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    await expect(
      saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
        { enrollmentId: pupils.a1!, absent: true, marks: "10" },
      ]),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      saveDraftMarks(handle.db, teacherB, ids.sheetMaths5A!, [
        { enrollmentId: pupils.a1!, absent: false, marks: "10" },
      ]),
    ).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    await expect(
      saveDraftMarks(handle.db, owner, ids.sheetMaths5A!, [
        { enrollmentId: pupils.a1!, absent: false, marks: "10" },
      ]),
    ).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    // Coaching: physics marks for the batch.
    await saveDraftMarks(handle.db, teacherA, ids.sheetPhysics!, [
      { enrollmentId: pupils.c1!, absent: false, marks: "27" },
    ]);
    const physics = await getMarkSheet(handle.db, teacherA, ids.sheetPhysics!);
    expect(
      physics?.lines.find((l) => l.enrollmentId === pupils.c1)?.evaluation,
    ).toMatchObject({ percent: "33.75", grade: "D", passed: true });
    expect(MarkSheetStateError).toBeDefined();
  });

  it("lets overseers in the branch read a sheet, nobody else", async () => {
    expect(
      (await getMarkSheet(handle.db, principal, ids.sheetMaths5A!))?.canEnter,
    ).toBe(false);
    expect(
      await getMarkSheet(handle.db, coordinatorNorth, ids.sheetMaths5A!),
    ).not.toBeNull();
    expect(
      await getMarkSheet(handle.db, teacherB, ids.sheetMaths5A!),
    ).toBeNull();
    expect(
      await getMarkSheet(handle.db, accountant, ids.sheetMaths5A!),
    ).toBeNull();
    expect(
      await getMarkSheet(handle.db, ownerBeta, ids.sheetMaths5A!),
    ).toBeNull();
    expect(await getMarkSheet(handle.db, owner, "nope")).toBeNull();
    const sheets = await listPaperSheets(handle.db, owner, [papers.maths!]);
    expect(
      sheets
        .get(papers.maths!)
        ?.map((s) => s.id)
        .sort(),
    ).toEqual([ids.sheetMaths5A!, ids.sheetMaths5B!].sort());
  });

  it("fixes the paper once marking starts, and the database refuses bad marks", async () => {
    await expect(
      updatePaper(handle.db, owner, papers.maths!, {
        maxMarks: "60",
        passMarks: "",
        heldOn: "",
      }),
    ).rejects.toBeInstanceOf(ExaminationHasMarksError);
    await expect(
      removePaper(handle.db, owner, papers.maths!),
    ).rejects.toBeInstanceOf(ExaminationHasMarksError);
    const [mark] = await sql<{ id: string }>(
      "select id from marks where mark_sheet_id = $1 and enrollment_id = $2",
      [ids.sheetMaths5A, pupils.a1],
    );
    await expect(
      sql("update marks set marks_obtained = 51 where id = $1", [mark!.id]),
    ).rejects.toMatchObject({ constraint: "marks_over_maximum" });
    await expect(
      sql("update marks set absent = true where id = $1", [mark!.id]),
    ).rejects.toMatchObject({ constraint: "marks_value_valid" });
    await expect(
      sql("delete from mark_sheets where id = $1", [ids.sheetMaths5A]),
    ).rejects.toMatchObject({ constraint: "mark_sheets_never_deleted" });
    await expect(
      sql("update mark_sheets set section_id = $2 where id = $1", [
        ids.sheetMaths5A,
        ids.sec5B,
      ]),
    ).rejects.toBeTruthy();
    const audit = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [ids.sheetMaths5A],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "mark_sheet.opened",
      "marks.saved",
      "marks.saved",
    ]);
  });
});

// ---------------------------------------------------------------- 22B.1

describe("states, separate approver and correction history (22B.1)", () => {
  beforeAll(marksFixture, 120_000);

  it("submits only a complete sheet, then freezes it", async () => {
    await expect(
      submitMarkSheet(handle.db, teacherA, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(MarksIncompleteError);
    await expect(
      submitMarkSheet(handle.db, teacherB, ids.sheetMaths5A!, []),
    ).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    await submitMarkSheet(handle.db, teacherA, ids.sheetMaths5A!, [
      { enrollmentId: pupils.a3!, absent: false, marks: "16.5" },
    ]);
    const view = await getMarkSheet(handle.db, teacherA, ids.sheetMaths5A!);
    expect(view).toMatchObject({ status: "submitted", canEnter: false });
    await expect(
      saveDraftMarks(handle.db, teacherA, ids.sheetMaths5A!, [
        { enrollmentId: pupils.a1!, absent: false, marks: "10" },
      ]),
    ).rejects.toBeInstanceOf(MarkSheetStateError);
    // Raw SQL cannot edit, add or remove a submitted mark.
    await expect(
      sql(
        "update marks set marks_obtained = 1 where mark_sheet_id = $1 and enrollment_id = $2",
        [ids.sheetMaths5A, pupils.a1],
      ),
    ).rejects.toMatchObject({ constraint: "marks_locked" });
    await expect(
      sql("delete from marks where mark_sheet_id = $1", [ids.sheetMaths5A]),
    ).rejects.toMatchObject({ constraint: "marks_locked" });
    await expect(
      sql(
        "update mark_sheets set status = 'draft', submitted_by_user_id = null, submitted_at = null where id = $1",
        [ids.sheetMaths5A],
      ),
    ).rejects.toMatchObject({ constraint: "mark_sheets_transition_invalid" });
  });

  it("refuses self-approval and wrong permissions; one step at a time", async () => {
    // The teacher has no approve permission at all.
    await expect(
      approveMarkSheet(handle.db, teacherA, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // Cannot publish before approval.
    await expect(
      publishMarkSheet(handle.db, principal, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(MarkSheetStateError);
    // Another institute and malformed ids learn nothing.
    await expect(
      approveMarkSheet(handle.db, ownerBeta, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(MarkSheetUnavailableError);
    // The database refuses the submitter approving even through raw SQL.
    const [sheetRow] = await sql<{ submitted_by_user_id: string }>(
      "select submitted_by_user_id from mark_sheets where id = $1",
      [ids.sheetMaths5A],
    );
    await expect(
      sql(
        "update mark_sheets set status = 'in_review', approved_by_user_id = $2, approved_at = now() where id = $1",
        [ids.sheetMaths5A, sheetRow!.submitted_by_user_id],
      ),
    ).rejects.toMatchObject({ constraint: "mark_sheets_self_approval" });
    const queue = await listReviewQueue(handle.db, coordinatorNorth);
    expect(queue.find((q) => q.sheetId === ids.sheetMaths5A)).toMatchObject({
      groupKey: expect.stringMatching(/^section:[0-9a-f-]{36}$/),
      status: "submitted",
    });
    await approveMarkSheet(handle.db, coordinatorNorth, ids.sheetMaths5A!);
    await expect(
      approveMarkSheet(handle.db, principal, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(MarkSheetStateError);
    // Coordinator cannot publish (no permission).
    await expect(
      publishMarkSheet(handle.db, coordinatorNorth, ids.sheetMaths5A!),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("records corrections with a reason and blocks correctors from approving", async () => {
    // Physics: submitted by teacher A, corrected by the principal, so the principal cannot approve it.
    await submitMarkSheet(handle.db, teacherA, ids.sheetPhysics!, [
      { enrollmentId: pupils.c2!, absent: true, marks: null },
    ]);
    const physics = await getMarkSheet(handle.db, principal, ids.sheetPhysics!);
    const c1 = physics!.lines.find((l) => l.enrollmentId === pupils.c1)!;
    await expect(
      correctMark(handle.db, principal, {
        markId: c1.markId!,
        absent: false,
        marks: "30",
        reason: "x",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      correctMark(handle.db, teacherA, {
        markId: c1.markId!,
        absent: false,
        marks: "30",
        reason: "Totalling error",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      correctMark(handle.db, principal, {
        markId: c1.markId!,
        absent: false,
        marks: "81",
        reason: "Totalling error",
      }),
    ).rejects.toBeInstanceOf(MarksOverMaximumError);
    await correctMark(handle.db, principal, {
      markId: c1.markId!,
      absent: false,
      marks: "30",
      reason: "Totalling error",
    });
    await expect(
      approveMarkSheet(handle.db, principal, ids.sheetPhysics!),
    ).rejects.toBeInstanceOf(SelfApprovalError);
    expect(
      (await listReviewQueue(handle.db, principal)).map((q) => q.sheetId),
    ).not.toContain(ids.sheetPhysics);
    await approveMarkSheet(handle.db, coordinatorNorth, ids.sheetPhysics!);
    await expect(
      publishMarkSheet(handle.db, principal, ids.sheetPhysics!),
    ).rejects.toBeInstanceOf(SelfApprovalError);
    await publishMarkSheet(handle.db, owner, ids.sheetPhysics!);
    // After publication only exams.publish corrects; the coordinator cannot.
    await expect(
      correctMark(handle.db, coordinatorNorth, {
        markId: c1.markId!,
        absent: true,
        reason: "Was absent that day",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await correctMark(handle.db, owner, {
      markId: c1.markId!,
      absent: true,
      reason: "Was absent that day",
    });
    const history = await listSheetCorrections(
      handle.db,
      teacherA,
      ids.sheetPhysics!,
    );
    expect(
      history?.map((h) => [
        h.previousMarks,
        h.newAbsent,
        h.newMarks,
        h.sheetStatus,
        h.reason,
      ]),
    ).toEqual([
      ["27.00", false, "30.00", "submitted", "Totalling error"],
      ["30.00", true, null, "published", "Was absent that day"],
    ]);
    expect(
      await listSheetCorrections(handle.db, teacherB, ids.sheetPhysics!),
    ).toBeNull();
    // Correction rows never change, and a mark cannot be changed by pointing at an old correction.
    await expect(
      sql(
        "update mark_corrections set reason = 'edited' where mark_sheet_id = $1",
        [ids.sheetPhysics],
      ),
    ).rejects.toMatchObject({ constraint: "mark_corrections_frozen" });
    await expect(
      sql("delete from mark_corrections where mark_sheet_id = $1", [
        ids.sheetPhysics,
      ]),
    ).rejects.toMatchObject({ constraint: "mark_corrections_frozen" });
    const [first] = await sql<{ id: string }>(
      "select id from mark_corrections where mark_sheet_id = $1 order by corrected_at limit 1",
      [ids.sheetPhysics],
    );
    await expect(
      sql(
        "update marks set absent = false, marks_obtained = 30, correction_id = $2 where id = $1",
        [c1.markId, first!.id],
      ),
    ).rejects.toMatchObject({ constraint: "marks_locked" });
    await expect(
      sql("update mark_sheets set status = 'in_review' where id = $1", [
        ids.sheetPhysics,
      ]),
    ).rejects.toMatchObject({ constraint: "mark_sheets_transition_invalid" });
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [ids.sheetPhysics],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "mark_sheet.opened",
      "marks.saved",
      "marks.submitted",
      "marks.corrected",
      "marks.approved",
      "marks.published",
      "marks.corrected",
    ]);
  });
});

describe("staff result view (22B.2)", () => {
  beforeAll(marksFixture, 120_000);

  it("shows totals by student to overseers only, with sheet states", async () => {
    const results = await getExamResults(handle.db, owner, ids.marksExam!);
    expect(results?.papers.map((p) => p.id)).toEqual(
      expect.arrayContaining([papers.maths, papers.science]),
    );
    const a2 = results!.rows.find((r) => r.enrollmentId === pupils.a2)!;
    // Absent in maths (out of 50), science not entered: 0 / 50.
    expect(a2.papers[papers.maths!]).toMatchObject({ state: "absent" });
    expect(a2.total).toEqual({
      obtained: "0",
      maximum: "50",
      percent: "0",
      counted: 1,
    });
    expect(results!.states.in_review).toBe(1);
    expect(
      await getExamResults(handle.db, teacherA, ids.marksExam!),
    ).toBeNull();
    expect(
      await getExamResults(handle.db, ownerBeta, ids.marksExam!),
    ).toBeNull();
    // The approved maths 5A sheet is waiting for a publisher, not for its approver's approval again.
    expect(
      (await listReviewQueue(handle.db, principal)).map((q) => q.sheetId),
    ).toContain(ids.sheetMaths5A);
    expect(await listReviewQueue(handle.db, teacherA)).toEqual([]);
  });
});
