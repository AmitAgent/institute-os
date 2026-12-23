import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { offEmail } from "@/integrations/email/types";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import { runJobs } from "@/jobs/runner";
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
  removeEnrollmentPlacement,
} from "@/modules/academics-school";
import {
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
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
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import {
  DistributionRefusedError,
  ResultPublicationError,
  addDemoGradeScale,
  addPaper,
  approveMarkSheet,
  cancelDistribution,
  correctMark,
  createExamination,
  getDistributionPanel,
  getDistributionReport,
  getExamHistory,
  getExamPublications,
  listDistributionRows,
  maskDestination,
  openMarkSheet,
  previewDistribution,
  publishCorrectedResult,
  publishEffect,
  publishMarkSheet,
  releaseResults,
  resendResultNotification,
  resultDeliveryState,
  retryFailedDistribution,
  saveResultSettings,
  sendDistribution,
  sheetGroupKey,
  submitMarkSheet,
  sweepPendingAutoDistributions,
  withdrawResult,
} from "@/modules/examinations";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  recordOptOut,
  resultHandler,
  saveNotificationSettings,
} from "@/modules/notifications";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  getMyChildResults,
  listMyChildren,
  listMyChildrenFees,
} from "@/modules/parent-portal";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import { templateClause } from "./template-db";

/**
 * Phase 40 acceptance tests (ADR-0048) on a real, throwaway PostgreSQL database: parents see only published results of
 * their own children; versions, corrections and withdrawal; bulk and automatic distribution, one message per guardian
 * and version, retries, cancellation, resend; actors and permission grants; tenant isolation.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p40_${process.pid}_${Date.now()}`;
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
let principal: AccessContext;
let teacherA: AccessContext; // maths + science in 5A, physics in the evening batch
let teacherB: AccessContext; // maths + science in 5B
let accountant: AccessContext;
let TODAY: string;
const kids: Record<string, { enrollmentId: string; studentId: string }> = {};
const mock = new MockWhatsApp();
const NOON_IST = new Date("2026-12-10T06:30:00Z");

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
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return contextOf(userId, tenantId);
}

let child = 0;
async function enrol(pairId: string, existingStudentId?: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: `Result Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  if (existingStudentId)
    await linkExistingStudent(handle.db, owner, id, existingStudentId);
  else await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, pairId);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

let guardianCount = 0;
async function guardian(
  studentId: string,
  o: {
    verified?: boolean;
    phone?: string;
    areas?: ("results" | "fees" | "attendance")[];
  } = {},
) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Phase40 Parent ${++guardianCount}`,
    phone: o.phone ?? "98765 43210",
  });
  const { id: linkId } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: true,
      permittedAccess: o.areas ?? ["results", "fees"],
    },
  });
  if (o.verified !== false)
    await verifyLink(handle.db, owner, linkId, "in_person");
  await saveGuardianNotificationPreferences(
    handle.db,
    { tenantId: ids.alpha!, guardianId, actorUserId: owner.userId },
    {
      whatsappOptIn: true,
      smsOptIn: false,
      emailOptIn: false,
      noticesEnabled: true,
      attendanceEnabled: true,
      feesEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
    },
  );
  return guardianId;
}
async function linkToStudent(guardianId: string, studentId: string) {
  const { id } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: true,
      permittedAccess: ["results", "fees"],
    },
  });
  await verifyLink(handle.db, owner, id, "in_person");
}

let portalCount = 0;
const signedIn = new Map<string, AccessContext>();
async function signInAs(guardianId: string) {
  const known = signedIn.get(guardianId);
  if (known) return known;
  const email = `p40.parent.${++portalCount}@example.in`;
  await createGuardianPortalAccess(
    handle.db,
    owner,
    {
      findOrCreateUser: async () => ({
        id: await makeUser(email),
        created: true,
      }),
      sendSetupLink: async () => {},
    },
    guardianId,
    { email },
  );
  const [user] = await sql<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  const context = await contextOf(user!.id, ids.alpha!);
  signedIn.set(guardianId, context);
  return context;
}

async function teacher(
  email: string,
  assignments: { sectionId?: string; batchId?: string; subjectId: string }[],
) {
  const context = await member(ids.alpha!, email, "teacher");
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName: `Teacher ${email.split("@")[0]}`,
    homeBranchId: ids.north!,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, staffId, context.membershipId);
  for (const pair of [ids.pSchool!, ids.pCoaching!])
    await assignStaffToBranchProgram(handle.db, owner, {
      staffId,
      branchProgramId: pair,
      startsOn: shiftDay(TODAY, -90),
    });
  for (const a of assignments)
    await assignTeacher(handle.db, owner, {
      staffId,
      kind: "subject_teacher",
      ...a,
      startsOn: shiftDay(TODAY, -60),
    });
  return context;
}

const run = () =>
  runJobs(handle.db, {
    "result.whatsapp": resultHandler(
      { whatsapp: mock, email: offEmail },
      () => NOON_IST,
    ),
    "result_corrected.whatsapp": resultHandler(
      { whatsapp: mock, email: offEmail },
      () => NOON_IST,
    ),
  });

let examCount = 0;
/** A school exam for class 5 with maths and science, or a coaching test for the evening batch with physics. */
async function makeExam(kind: "school" | "coaching" = "school") {
  const examId = (
    await createExamination(
      handle.db,
      owner,
      kind === "school"
        ? {
            kind: "school",
            category: "unit_test",
            name: `Unit test ${++examCount}`,
            classId: ids.class5!,
            academicYearId: ids.year!,
            gradeScaleId: ids.scale!,
          }
        : {
            kind: "coaching",
            category: "mock_test",
            name: `Mock ${++examCount}`,
            batchId: ids.evening!,
            gradeScaleId: ids.scale!,
          },
    )
  ).id;
  const papers: Record<string, string> = {};
  for (const [name, subjectId] of kind === "school"
    ? ([
        ["maths", ids.maths!],
        ["science", ids.science!],
      ] as const)
    : ([["physics", ids.physics!]] as const))
    papers[name] = (
      await addPaper(handle.db, owner, examId, {
        subjectId,
        maxMarks: "50",
        passMarks: "",
        heldOn: "",
      })
    ).id;
  return { examId, papers };
}

/** Enters, submits and approves one sheet; returns its id (not published). */
async function markSheet(
  by: AccessContext,
  paperId: string,
  group: { sectionId: string } | { batchId: string },
  marks: Record<string, string | "absent">,
) {
  const { id } = await openMarkSheet(handle.db, by, paperId, group);
  await submitMarkSheet(
    handle.db,
    by,
    id,
    Object.entries(marks).map(([k, v]) => ({
      enrollmentId: kids[k]!.enrollmentId,
      absent: v === "absent",
      marks: v === "absent" ? "" : v,
    })),
  );
  await approveMarkSheet(handle.db, principal, id);
  return id;
}

/** A school exam with 5A (s1, s2) and 5B (s3) marked, approved and published by the owner. */
async function publishedSchoolExam(o: { publish5B?: boolean } = {}) {
  const { examId, papers } = await makeExam("school");
  const a = { sectionId: ids.secA! };
  const b = { sectionId: ids.secB! };
  const sheets = [
    await markSheet(teacherA, papers.maths!, a, { s1: "45", s2: "20" }),
    await markSheet(teacherA, papers.science!, a, { s1: "40", s2: "absent" }),
  ];
  const sheetsB = [
    await markSheet(teacherB, papers.maths!, b, { s3: "30" }),
    await markSheet(teacherB, papers.science!, b, { s3: "35" }),
  ];
  for (const s of sheets) await publishMarkSheet(handle.db, owner, s);
  if (o.publish5B !== false)
    for (const s of sheetsB) await publishMarkSheet(handle.db, owner, s);
  return { examId, papers, sheets, sheetsB };
}

const settings = (switches: { result: boolean; corrected?: boolean }) =>
  saveNotificationSettings(handle.db, owner, {
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
    switches: {
      receipt: { whatsapp: true, email: false },
      notice: { whatsapp: true, email: false },
      absence: { whatsapp: false, email: false },
      absence_corrected: { whatsapp: false, email: false },
      reminder: { whatsapp: false, email: false },
      result: { whatsapp: switches.result, email: false },
      result_corrected: {
        whatsapp: switches.corrected ?? switches.result,
        email: false,
      },
      class_cover: { whatsapp: false, email: false },
      learning_note: { whatsapp: true, email: false },
      parent_update: { whatsapp: true, email: false },
    },
  });

const keyA = () => sheetGroupKey({ sectionId: ids.secA! });
const keyB = () => sheetGroupKey({ sectionId: ids.secB! });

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

  ids.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  const school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.schoolProgram = school;
  const coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  ids.pSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: school,
    })
  ).id;
  ids.pCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: coaching,
    })
  ).id;
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  ids.class5 = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "Class 5",
    })
  ).id;
  for (const name of ["A", "B"])
    ids[`sec${name}`] = (
      await createSchoolSection(handle.db, owner, {
        classId: ids.class5,
        academicYearId: ids.year,
        name,
      })
    ).id;
  ids.maths = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "Mathematics",
    })
  ).id;
  ids.science = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "Science",
    })
  ).id;
  ids.physics = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pCoaching,
      name: "Physics",
    })
  ).id;
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pCoaching,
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
  ids.scale = (await addDemoGradeScale(handle.db, owner)).id;

  principal = await member(ids.alpha, "principal@example.in", "principal");
  accountant = await member(ids.alpha, "accounts@example.in", "accountant");
  teacherA = await teacher("teacher-a@example.in", [
    { sectionId: ids.secA, subjectId: ids.maths },
    { sectionId: ids.secA, subjectId: ids.science },
    { batchId: ids.evening, subjectId: ids.physics },
  ]);
  teacherB = await teacher("teacher-b@example.in", [
    { sectionId: ids.secB, subjectId: ids.maths },
    { sectionId: ids.secB, subjectId: ids.science },
  ]);

  // s1 and s2 in 5A, s3 in 5B. s1 is also in the evening coaching batch (same student, second enrollment).
  for (const [k, sectionId] of [
    ["s1", ids.secA],
    ["s2", ids.secA],
    ["s3", ids.secB],
  ] as const) {
    kids[k] = await enrol(ids.pSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: kids[k]!.enrollmentId,
      sectionId,
    });
  }
  kids.s1c = await enrol(ids.pCoaching, kids.s1!.studentId);
  await assignEnrollmentToBatch(handle.db, owner, {
    enrollmentId: kids.s1c.enrollmentId,
    batchId: ids.evening,
  });
  // s1: two verified parents; s2: one verified, one opted out; s3: one verified parent.
  ids.g1a = await guardian(kids.s1!.studentId);
  ids.g1b = await guardian(kids.s1!.studentId);
  ids.g2 = await guardian(kids.s2!.studentId);
  ids.g2out = await guardian(kids.s2!.studentId);
  await recordOptOut(handle.db, owner, {
    guardianId: ids.g2out,
    channel: "all",
    reason: "",
  });
  ids.g3 = await guardian(kids.s3!.studentId);
  for (const event of ["result", "result_corrected"])
    await sql(
      "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, $2, 'whatsapp', 'hi', $3)",
      [ids.alpha, event, `${event}_available`],
    );
  await settings({ result: true });
}, 300_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

beforeEach(async () => {
  mock.reset();
  await sql(
    "update notification_jobs set status = 'cancelled', locked_at = null, locked_by = null, finished_at = now() where status in ('queued', 'running')",
  );
});

describe("publication versions (40)", () => {
  it("the last published sheet of a section releases version 1; drafts and unapproved marks never do", async () => {
    const { examId, papers } = await makeExam("school");
    const maths = await markSheet(
      teacherA,
      papers.maths!,
      { sectionId: ids.secA! },
      { s1: "45", s2: "20" },
    );
    // Science still a draft: publishing maths releases nothing.
    const { id: science } = await openMarkSheet(
      handle.db,
      teacherA,
      papers.science!,
      { sectionId: ids.secA! },
    );
    expect(await publishMarkSheet(handle.db, owner, maths)).toBeNull();
    expect(
      (await getExamPublications(handle.db, owner, examId))!.groups[0],
    ).toMatchObject({ ready: false, current: null });
    await expect(
      releaseResults(handle.db, owner, examId, keyA()),
    ).rejects.toMatchObject({ reason: "not_ready" });
    // The database refuses a publication while a sheet is not published, whoever asks.
    await expect(
      sql(
        `insert into result_publications (tenant_id, examination_id, branch_program_id, branch_id, section_id, version,
           status, papers, pass_percent, student_count, published_by_user_id)
         select tenant_id, id, branch_program_id, branch_id, $2, 1, 'published', '[]', 33, 0, $3 from examinations where id = $1`,
        [examId, ids.secA, owner.userId],
      ),
    ).rejects.toMatchObject({
      constraint: "result_publications_sheets_published",
    });
    // Parents see nothing yet.
    const parent = await signInAs(ids.g1a!);
    const before = await getMyChildResults(
      handle.db,
      parent,
      kids.s1!.studentId,
    );
    expect(
      before!.enrollments
        .flatMap((e) => e.results)
        .filter((r) => r.examName.endsWith(String(examCount))),
    ).toEqual([]);

    await submitMarkSheet(handle.db, teacherA, science, [
      { enrollmentId: kids.s1!.enrollmentId, absent: false, marks: "40" },
      { enrollmentId: kids.s2!.enrollmentId, absent: true, marks: "" },
    ]);
    await approveMarkSheet(handle.db, principal, science);
    expect(await publishEffect(handle.db, owner, science)).toEqual({
      releases: true,
      autoNotify: false,
    });
    const released = await publishMarkSheet(handle.db, owner, science);
    expect(released).toMatchObject({ version: 1, autoNotify: false });
    const group = (await getExamPublications(handle.db, owner, examId))!
      .groups[0]!;
    expect(group.current).toMatchObject({
      version: 1,
      status: "published",
      studentCount: 2,
    });
    // Twice: nothing more.
    await expect(
      releaseResults(handle.db, owner, examId, keyA()),
    ).rejects.toMatchObject({ reason: "already_published" });

    const view = await getMyChildResults(handle.db, parent, kids.s1!.studentId);
    const result = view!.enrollments
      .flatMap((e) => e.results)
      .find((r) => r.publicationId === released!.publicationId)!;
    expect(
      result.subjects.map((s) => [s.subjectName, s.marks, s.absent]),
    ).toEqual([
      ["Mathematics", "45", false],
      ["Science", "40", false],
    ]);
    expect(result).toMatchObject({
      complete: true,
      totalObtained: "85",
      totalMax: "100",
      percent: "85",
      rank: null,
    });
  });

  it("a correction reaches parents only as a new version with a reason; versions are never overwritten", async () => {
    const { examId, sheets } = await publishedSchoolExam();
    const parent = await signInAs(ids.g2!);
    const current = async () =>
      (await getMyChildResults(
        handle.db,
        parent,
        kids.s2!.studentId,
      ))!.enrollments
        .flatMap((e) => e.results)
        .find((r) => r.examName === `Unit test ${examCount}`)!;
    expect((await current()).subjects[0]!.marks).toBe("20");
    // Nothing changed yet: refused.
    await expect(
      publishCorrectedResult(handle.db, owner, {
        examinationId: examId,
        groupKey: keyA(),
        reason: "Recheck",
      }),
    ).rejects.toMatchObject({ reason: "unchanged" });
    const [mark] = await sql<{ id: string }>(
      "select id from marks where mark_sheet_id = $1 and enrollment_id = $2",
      [sheets[0], kids.s2!.enrollmentId],
    );
    await correctMark(handle.db, owner, {
      markId: mark!.id,
      absent: false,
      marks: "25",
      reason: "Totalling error",
    });
    // Parents still see version 1 until the correction is published.
    expect((await current()).subjects[0]!.marks).toBe("20");
    const panel = await getExamPublications(handle.db, owner, examId);
    expect(
      panel!.groups.find((g) => g.groupKey === keyA())!.changedSinceCurrent,
    ).toBe(true);
    const v2 = await publishCorrectedResult(handle.db, owner, {
      examinationId: examId,
      groupKey: keyA(),
      reason: "Totalling error in maths",
    });
    expect(v2.version).toBe(2);
    const now = await current();
    expect(now).toMatchObject({ version: 2, corrected: true });
    expect(now.subjects[0]!.marks).toBe("25");
    const versions = await sql<{ version: number; status: string }>(
      "select version, status from result_publications where examination_id = $1 and section_id = $2 order by version",
      [examId, ids.secA],
    );
    expect(versions).toEqual([
      { version: 1, status: "superseded" },
      { version: 2, status: "corrected" },
    ]);
    // The database keeps earlier versions as they were.
    await expect(
      sql(
        "update result_publication_students set percent = 99 where publication_id = (select id from result_publications where examination_id = $1 and version = 1 and section_id = $2)",
        [examId, ids.secA],
      ),
    ).rejects.toMatchObject({
      constraint: "result_publication_students_frozen",
    });
    await expect(
      sql(
        "update result_publications set status = 'published' where examination_id = $1 and version = 1 and section_id = $2",
        [examId, ids.secA],
      ),
    ).rejects.toMatchObject({ constraint: "result_publications_status_order" });
    await expect(
      sql("delete from result_publications where examination_id = $1", [
        examId,
      ]),
    ).rejects.toThrow();
  });

  it("withdrawing hides the result from parents and records who and why", async () => {
    const { examId } = await publishedSchoolExam();
    const parent = await signInAs(ids.g3!);
    const visible = async () =>
      (await getMyChildResults(
        handle.db,
        parent,
        kids.s3!.studentId,
      ))!.enrollments
        .flatMap((e) => e.results)
        .some((r) => r.examName === `Unit test ${examCount}`);
    expect(await visible()).toBe(true);
    const group = (await getExamPublications(
      handle.db,
      owner,
      examId,
    ))!.groups.find((g) => g.groupKey === keyB())!;
    await expect(
      withdrawResult(handle.db, teacherB, {
        publicationId: group.current!.id,
        reason: "Wrong paper",
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await withdrawResult(handle.db, owner, {
      publicationId: group.current!.id,
      reason: "Wrong paper",
    });
    expect(await visible()).toBe(false);
    const after = (await getExamPublications(
      handle.db,
      owner,
      examId,
    ))!.groups.find((g) => g.groupKey === keyB())!;
    expect(after.current).toBeNull();
    expect(after.versions[0]).toMatchObject({
      status: "withdrawn",
      withdrawReason: "Wrong paper",
    });
    // Released again as a new version.
    await publishCorrectedResult(handle.db, owner, {
      examinationId: examId,
      groupKey: keyB(),
      reason: "Paper checked",
    });
    expect(await visible()).toBe(true);
  });
});

describe("parent results (40)", () => {
  it("a guardian sees only their own child; another child's id, a malformed id and a link without results get null", async () => {
    await publishedSchoolExam();
    const parentA = await signInAs(ids.g1b!);
    expect(
      await getMyChildResults(handle.db, parentA, kids.s3!.studentId),
    ).toBeNull();
    expect(await getMyChildResults(handle.db, parentA, "not-an-id")).toBeNull();
    // A link that does not include results: null, and no result messages either (resolver).
    const other = await enrol(ids.pSchool!);
    const noResults = await guardian(other.studentId, { areas: ["fees"] });
    const parentNo = await signInAs(noResults);
    expect(
      await getMyChildResults(handle.db, parentNo, other.studentId),
    ).toBeNull();
  });

  it("a guardian of two children sees both and nothing else; the fees tab lists each child", async () => {
    const first = await enrol(ids.pSchool!);
    const second = await enrol(ids.pSchool!);
    const both = await guardian(first.studentId);
    await linkToStudent(both, second.studentId);
    const parent = await signInAs(both);
    const children = await listMyChildren(handle.db, parent);
    expect(children.map((c) => c.studentId).sort()).toEqual(
      [first.studentId, second.studentId].sort(),
    );
    expect(
      await getMyChildResults(handle.db, parent, kids.s1!.studentId),
    ).toBeNull();
    const fees = await listMyChildrenFees(handle.db, parent);
    expect(fees.map((f) => f.studentId).sort()).toEqual(
      [first.studentId, second.studentId].sort(),
    );
    expect(fees.every((f) => f.feesVisible)).toBe(true);
  });

  it("a student in school and coaching sees each result under its own enrollment; ranks only when turned on", async () => {
    await publishedSchoolExam();
    const { papers } = await makeExam("coaching");
    const sheet = await markSheet(
      teacherA,
      papers.physics!,
      { batchId: ids.evening! },
      { s1c: "30" },
    );
    await publishMarkSheet(handle.db, owner, sheet);
    const parent = await signInAs(ids.g1a!);
    const view = (await getMyChildResults(
      handle.db,
      parent,
      kids.s1!.studentId,
    ))!;
    const school = view.enrollments.find(
      (e) => e.enrollmentId === kids.s1!.enrollmentId,
    )!;
    const coaching = view.enrollments.find(
      (e) => e.enrollmentId === kids.s1c!.enrollmentId,
    )!;
    expect(school.results.every((r) => r.kind === "school")).toBe(true);
    expect(coaching.results.map((r) => [r.kind, r.groupLabel])).toEqual([
      ["coaching", "JEE Foundation – Evening"],
    ]);
    expect(school.results[0]!.rank).toBeNull();
    await saveResultSettings(handle.db, owner, {
      showRanks: true,
      autoNotify: false,
      rules: [],
    });
    const ranked = (await getMyChildResults(
      handle.db,
      parent,
      kids.s1!.studentId,
    ))!;
    expect(
      ranked.enrollments.find((e) => e.enrollmentId === kids.s1!.enrollmentId)!
        .results[0]!.rank,
    ).toBe(1);
    await saveResultSettings(handle.db, owner, {
      showRanks: false,
      autoNotify: false,
      rules: [],
    });
  });

  it("a mark missing from a published result is shown as missing, never zero, with no total", async () => {
    const { examId, papers } = await makeExam("school");
    const a = { sectionId: ids.secA! };
    const maths = await markSheet(teacherA, papers.maths!, a, {
      s1: "45",
      s2: "20",
    });
    const science = await markSheet(teacherA, papers.science!, a, {
      s1: "40",
      s2: "35",
    });
    // A student joins 5A after marking: on the roster, but with no marks.
    kids.late = await enrol(ids.pSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: kids.late.enrollmentId,
      sectionId: ids.secA!,
    });
    const lateParent = await guardian(kids.late.studentId);
    await publishMarkSheet(handle.db, owner, maths);
    await publishMarkSheet(handle.db, owner, science);
    const parent = await signInAs(lateParent);
    const view = (await getMyChildResults(
      handle.db,
      parent,
      kids.late.studentId,
    ))!;
    const r = view.enrollments[0]!.results.find(
      (x) => x.examName === `Unit test ${examCount}`,
    )!;
    expect(r.subjects.map((s) => s.marks)).toEqual([null, null]);
    expect(r).toMatchObject({
      complete: false,
      totalObtained: null,
      percent: null,
      grade: null,
    });
    // And they are left out of distribution, with the reason.
    const { preview } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    expect(preview.excluded).toContainEqual(
      expect.objectContaining({ reason: "missing_marks" }),
    );
    // Leave 5A as it was for the other tests.
    await removeEnrollmentPlacement(handle.db, owner, {
      enrollmentId: kids.late.enrollmentId,
      academicYearId: ids.year!,
      reason: "Test clean-up",
    });
  });
});

describe("distribution (40)", () => {
  it("previews, then queues one private message per eligible guardian; opted-out skipped; 5B never included", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId, preview } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    expect(preview.eligible.map((s) => s.enrollmentId).sort()).toEqual(
      [kids.s1!.enrollmentId, kids.s2!.enrollmentId].sort(),
    );
    expect(preview.counts).toMatchObject({
      eligibleStudents: 2,
      eligibleGuardians: 3,
      skippedGuardians: 1,
    });
    expect(
      preview.guardians.find((g) => g.decision === "opted_out"),
    ).toBeTruthy();
    expect(preview.sample).not.toMatch(/\b(45|20|40)\b/); // no marks in the message
    expect(await listDistributionRows(handle.db, ids.alpha!, batchId)).toEqual(
      [],
    );

    const counts = await sendDistribution(handle.db, owner, batchId);
    expect(counts).toEqual({ queued: 3, skipped: 1, already: 0 });
    const rows = await listDistributionRows(handle.db, ids.alpha!, batchId);
    expect(rows.map((r) => r.guardianId).sort()).toEqual(
      [ids.g1a, ids.g1b, ids.g2, ids.g2out].sort(),
    );
    expect(rows.every((r) => r.enrollmentId !== kids.s3!.enrollmentId)).toBe(
      true,
    );
    expect(rows.find((r) => r.guardianId === ids.g2out)).toMatchObject({
      status: "skipped",
      skipReason: "opted_out",
    });
    expect(rows.every((r) => r.maskedDestination === "•••••• 3210")).toBe(true);

    // A second click on the same preview is refused; a new distribution of the same version queues nothing new.
    await expect(
      sendDistribution(handle.db, owner, batchId),
    ).rejects.toBeInstanceOf(DistributionRefusedError);
    const again = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    expect(await sendDistribution(handle.db, owner, again.batchId)).toEqual({
      queued: 0,
      skipped: 0,
      already: 4,
    });

    // Duplicate job runs: each guardian gets one message, without marks.
    await run();
    await run();
    expect(mock.sent).toHaveLength(3);
    expect(mock.sent.every((s) => s.template === "result_available")).toBe(
      true,
    );
    expect(mock.sent.flatMap((s) => s.parameters).join(" ")).not.toMatch(
      /\b(45|20|40)\b/,
    );
    const report = await getDistributionReport(handle.db, owner, batchId);
    expect(
      report!.lines.filter((l) => l.state === "sent_to_provider"),
    ).toHaveLength(3);
    expect(report!.batch.status).toBe("completed");
    const panel = await getDistributionPanel(handle.db, owner, examId);
    expect(panel!.counts.sent_to_provider).toBe(3);
    expect(panel!.skipReasons).toEqual({ opted_out: 1 });
  });

  it("draft or unpublished results cannot be distributed", async () => {
    const { examId } = await publishedSchoolExam({ publish5B: false });
    await expect(
      previewDistribution(handle.db, owner, {
        examinationId: examId,
        groupKeys: [keyB()],
      }),
    ).rejects.toMatchObject({ reason: "not_published" });
    const { preview } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA(), keyB()],
    });
    expect(preview.unpublishedGroups.map((g) => g.groupKey)).toEqual([keyB()]);
    expect(
      preview.eligible.every((s) => s.enrollmentId !== kids.s3!.enrollmentId),
    ).toBe(true);
  });

  it("a coaching batch distributes without any class or section", async () => {
    const { examId, papers } = await makeExam("coaching");
    const sheet = await markSheet(
      teacherA,
      papers.physics!,
      { batchId: ids.evening! },
      { s1c: "40" },
    );
    await publishMarkSheet(handle.db, owner, sheet);
    const { batchId, preview } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [sheetGroupKey({ batchId: ids.evening! })],
    });
    expect(preview.eligible.map((s) => s.enrollmentId)).toEqual([
      kids.s1c!.enrollmentId,
    ]);
    expect(await sendDistribution(handle.db, owner, batchId)).toMatchObject({
      queued: 2,
    });
  });

  it("a provider failure retries without duplicates; an invalid number fails alone; retry-failed retries only transient errors", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, owner, batchId);
    // First send: one timeout (retryable), then the rest go through.
    mock.failNext("network", true);
    await run();
    expect(mock.sent).toHaveLength(2);
    await sql(
      "update notification_jobs set next_run_at = now() - interval '1 second' where status = 'queued'",
    );
    await run();
    expect(mock.sent).toHaveLength(3); // the timed-out guardian once, no duplicates
    // A permanent rejection fails that one guardian only, and is not retried.
    const { examId: exam2 } = await publishedSchoolExam();
    const second = await previewDistribution(handle.db, owner, {
      examinationId: exam2,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, owner, second.batchId);
    mock.reset();
    mock.failNext("rejected_400", false);
    await run();
    expect(mock.sent).toHaveLength(2);
    const report = await getDistributionReport(
      handle.db,
      owner,
      second.batchId,
    );
    expect(
      report!.lines.filter((l) => l.state === "failed").map((l) => l.error),
    ).toEqual(["rejected_400"]);
    expect(report!.batch.status).toBe("partially_sent");
    await expect(
      retryFailedDistribution(handle.db, owner, second.batchId),
    ).rejects.toMatchObject({ reason: "nothing_to_retry" });
    // Portal access is untouched by a failed message.
    const parent = await signInAs(ids.g1a!);
    expect(
      await getMyChildResults(handle.db, parent, kids.s1!.studentId),
    ).not.toBeNull();
    // A transient final failure can be retried by someone with exams.resend.
    // A transient error on the last attempt ("gave_up") can be retried by someone with exams.resend.
    const { examId: exam3 } = await publishedSchoolExam();
    const third = await previewDistribution(handle.db, owner, {
      examinationId: exam3,
      groupKeys: [keyB()],
    });
    await sendDistribution(handle.db, owner, third.batchId);
    await sql(
      "update notification_jobs set max_attempts = 1 where status = 'queued'",
    );
    mock.reset();
    mock.failNext("network", true);
    await run();
    expect(mock.sent).toHaveLength(0);
    const gaveUp = await getDistributionReport(handle.db, owner, third.batchId);
    expect(gaveUp!.lines.map((l) => [l.state, l.error])).toEqual([
      ["failed", "gave_up"],
    ]);
    await expect(
      retryFailedDistribution(handle.db, teacherA, third.batchId),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    expect(
      await retryFailedDistribution(handle.db, owner, third.batchId),
    ).toMatchObject({ queued: 1 });
    await run();
    expect(mock.sent).toHaveLength(1);
  });

  it("stop cancels unsent messages; resume queues them; resend never republishes", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, owner, batchId);
    expect(await cancelDistribution(handle.db, owner, batchId)).toEqual({
      cancelled: 3,
    });
    await run();
    expect(mock.sent).toHaveLength(0);
    expect(
      (await getDistributionReport(handle.db, owner, batchId))!.batch.status,
    ).toBe("cancelled");
    expect(await sendDistribution(handle.db, owner, batchId)).toMatchObject({
      queued: 3,
    });
    await run();
    expect(mock.sent).toHaveLength(3);
    const versionsBefore = await sql(
      "select id, status from result_publications where examination_id = $1 order by id",
      [examId],
    );
    const [row] = (
      await listDistributionRows(handle.db, ids.alpha!, batchId)
    ).filter((r) => r.status === "queued");
    await resendResultNotification(handle.db, owner, row!.id);
    await run();
    expect(mock.sent).toHaveLength(4);
    expect(
      await sql(
        "select id, status from result_publications where examination_id = $1 order by id",
        [examId],
      ),
    ).toEqual(versionsBefore);
    // The resend limit holds.
    await resendResultNotification(handle.db, owner, row!.id);
    await expect(
      resendResultNotification(handle.db, owner, row!.id),
    ).rejects.toMatchObject({ reason: "retry_limit" });
  });

  it("a withdrawn or superseded version is not announced, even when its job was already queued", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyB()],
    });
    await sendDistribution(handle.db, owner, batchId);
    const group = (await getExamPublications(
      handle.db,
      owner,
      examId,
    ))!.groups.find((g) => g.groupKey === keyB())!;
    await withdrawResult(handle.db, owner, {
      publicationId: group.current!.id,
      reason: "Wrong paper",
    });
    await run();
    expect(mock.sent).toHaveLength(0);
    const rows = await listDistributionRows(handle.db, ids.alpha!, batchId);
    expect(
      rows
        .filter((r) => r.status !== "skipped")
        .every((r) => r.status === "cancelled"),
    ).toBe(true);
  });

  it("a corrected version is announced as a correction, once per guardian", async () => {
    const { examId, sheets } = await publishedSchoolExam();
    const first = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, owner, first.batchId);
    await run();
    const [mark] = await sql<{ id: string }>(
      "select id from marks where mark_sheet_id = $1 and enrollment_id = $2",
      [sheets[1], kids.s1!.enrollmentId],
    );
    await correctMark(handle.db, owner, {
      markId: mark!.id,
      absent: false,
      marks: "41",
      reason: "Recount",
    });
    await publishCorrectedResult(handle.db, owner, {
      examinationId: examId,
      groupKey: keyA(),
      reason: "Recount of science",
    });
    mock.reset();
    const second = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    expect(
      await sendDistribution(handle.db, owner, second.batchId),
    ).toMatchObject({ queued: 3, already: 0 });
    await run();
    expect(mock.sent.map((s) => s.template)).toEqual(
      Array(3).fill("result_corrected_available"),
    );
  });

  it("automatic distribution: off by default; when on, queued after the publish commits, once, even with the sweep", async () => {
    const { examId: offExam } = await publishedSchoolExam();
    expect(
      await sql(
        "select 1 from result_distribution_batches where examination_id = $1",
        [offExam],
      ),
    ).toEqual([]);
    await saveResultSettings(handle.db, owner, {
      showRanks: false,
      autoNotify: false,
      rules: [
        {
          programId: ids.schoolProgram!,
          category: "unit_test",
          autoNotify: true,
        },
      ],
    });
    const { examId } = await publishedSchoolExam();
    const batches = await sql<{
      mode: string;
      initiated_by_user_id: string;
      queued_count: number;
    }>(
      "select mode, initiated_by_user_id, queued_count from result_distribution_batches where examination_id = $1 order by created_at",
      [examId],
    );
    expect(batches).toEqual([
      {
        mode: "automatic_on_publish",
        initiated_by_user_id: owner.userId,
        queued_count: 3,
      },
      {
        mode: "automatic_on_publish",
        initiated_by_user_id: owner.userId,
        queued_count: 1,
      },
    ]);
    expect(await sweepPendingAutoDistributions(handle.db)).toBe(0);
    await run();
    expect(mock.sent).toHaveLength(4);
    // A pending flag left by a crash is picked up by the sweep, once.
    const { examId: crashed } = await publishedSchoolExam({ publish5B: false });
    const [p] = await sql<{ id: string }>(
      "select id from result_publications where examination_id = $1",
      [crashed],
    );
    await sql("delete from result_notification_deliveries where false"); // no-op: rows are never deleted
    await sql(
      "alter table result_publications disable trigger result_publications_guard",
    );
    await sql(
      "update result_publications set auto_distribution = 'pending', published_at = now() - interval '5 minutes' where id = $1",
      [p!.id],
    );
    await sql(
      "alter table result_publications enable trigger result_publications_guard",
    );
    expect(await sweepPendingAutoDistributions(handle.db)).toBe(1);
    expect(await sweepPendingAutoDistributions(handle.db)).toBe(0);
    await saveResultSettings(handle.db, owner, {
      showRanks: false,
      autoNotify: false,
      rules: [],
    });
  });

  it("a provider failure never unpublishes: the publish commits even when queuing throws", async () => {
    await saveResultSettings(handle.db, owner, {
      showRanks: false,
      autoNotify: true,
      rules: [],
    });
    await sql(
      "alter table result_distribution_batches add constraint p40_block check (false) not valid",
    );
    try {
      const { examId } = await publishedSchoolExam();
      const rows = await sql<{ status: string; auto_distribution: string }>(
        "select status, auto_distribution from result_publications where examination_id = $1",
        [examId],
      );
      expect(
        rows.every(
          (r) => r.status === "published" && r.auto_distribution === "pending",
        ),
      ).toBe(true);
    } finally {
      await sql(
        "alter table result_distribution_batches drop constraint p40_block",
      );
      await saveResultSettings(handle.db, owner, {
        showRanks: false,
        autoNotify: false,
        rules: [],
      });
    }
  });
});

describe("scope, actors and isolation (40)", () => {
  it("a teacher with exams.distribute reaches only the groups they teach; without it, nothing", async () => {
    const { examId } = await publishedSchoolExam();
    await expect(
      previewDistribution(handle.db, teacherB, {
        examinationId: examId,
        groupKeys: [keyB()],
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    const withGrant: AccessContext = {
      ...teacherB,
      permissions: new Set([...teacherB.permissions, "exams.distribute"]),
    };
    const { preview } = await previewDistribution(handle.db, withGrant, {
      examinationId: examId,
      groupKeys: [keyB()],
    });
    expect(preview.eligible.map((s) => s.enrollmentId)).toEqual([
      kids.s3!.enrollmentId,
    ]);
    await expect(
      previewDistribution(handle.db, withGrant, {
        examinationId: examId,
        groupKeys: [keyA()],
      }),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
    await expect(
      previewDistribution(handle.db, accountant, {
        examinationId: examId,
        groupKeys: [keyA()],
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });

  it("another institute sees no publication, distribution or delivery, and cannot act on them", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId } = await previewDistribution(handle.db, owner, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, owner, batchId);
    expect(await getExamPublications(handle.db, ownerBeta, examId)).toBeNull();
    expect(await getDistributionPanel(handle.db, ownerBeta, examId)).toBeNull();
    expect(
      await getDistributionReport(handle.db, ownerBeta, batchId),
    ).toBeNull();
    await expect(
      sendDistribution(handle.db, ownerBeta, batchId),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
    await expect(
      cancelDistribution(handle.db, ownerBeta, batchId),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
    const [row] = await listDistributionRows(handle.db, ids.alpha!, batchId);
    await expect(
      resendResultNotification(handle.db, ownerBeta, row!.id),
    ).rejects.toMatchObject({ reason: "not_found" });
    await expect(
      releaseResults(handle.db, ownerBeta, examId, keyA()),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
  });

  it("history names the actual people; a temporary grant is shown as granted, never as the actor", async () => {
    const { examId } = await publishedSchoolExam();
    const { batchId } = await previewDistribution(handle.db, principal, {
      examinationId: examId,
      groupKeys: [keyA()],
    });
    await sendDistribution(handle.db, principal, batchId);
    const history = (await getExamHistory(handle.db, owner, examId))!;
    const a = history.find((h) => h.groupKey === keyA())!;
    expect(a.enteredBy.map((x) => x.name)).toEqual(["teacher-a"]);
    expect(a.submittedBy.map((x) => x.name)).toEqual(["teacher-a"]);
    expect(a.approvedBy.map((x) => x.name)).toEqual(["principal"]);
    expect(a.publishedBy.map((x) => x.name)).toEqual(["owner-alpha"]);
    expect(a.sentBy).toEqual([{ name: "principal", grantedBy: null }]);
    const audit = await sql<{ actor_user_id: string; action: string }>(
      "select actor_user_id, action from audit_logs where resource_id = $1 order by created_at",
      [batchId],
    );
    expect(audit.map((r) => [r.action, r.actor_user_id])).toEqual([
      ["results.distribution_previewed", principal.userId],
      ["results.distribution_queued", principal.userId],
    ]);
  });

  it("the delivery state reads accepted as sent, and delivered or read only from the provider", () => {
    const base = {
      status: "queued",
      skipReason: null,
      jobStatus: "succeeded",
      jobError: null,
      deliveryError: null,
    };
    expect(
      resultDeliveryState({ ...base, deliveryStatus: "queued" }).state,
    ).toBe("sent_to_provider");
    expect(
      resultDeliveryState({ ...base, deliveryStatus: "delivered" }).state,
    ).toBe("delivered");
    expect(resultDeliveryState({ ...base, deliveryStatus: "read" }).state).toBe(
      "read",
    );
    expect(
      resultDeliveryState({
        ...base,
        jobStatus: "queued",
        deliveryStatus: null,
      }).state,
    ).toBe("queued");
    expect(maskDestination("email", "asha@example.in")).toBe("a•••@example.in");
  });

  it("results errors carry a reason for the screen", () => {
    expect(new ResultPublicationError("unchanged").message).toMatch(
      /nothing to correct/,
    );
  });
});
