import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { MockStorage } from "@/integrations/storage/mock";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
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
  promoteSection,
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
import {
  getAttendanceSheet,
  listSubmittedSessions,
  openAttendanceSession,
  saveAttendanceDraft,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import {
  addDemoGradeScale,
  addPaper,
  approveMarkSheet,
  createExamination,
  getExamAnalysis,
  getMarkSheet,
  getStudentTrend,
  openMarkSheet,
  publishMarkSheet,
  sheetGroupKey,
  submitMarkSheet,
  withdrawResult,
} from "@/modules/examinations";
import {
  createReportCardTemplate,
  downloadReportCardsZip,
  generateReportCards,
  previewReportCardPdf,
  previewReportCards,
  reportCardLink,
  saveReportCardRemark,
  type CardInstitute,
  type CardKey,
} from "@/modules/examinations/report-cards";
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
  saveNotificationSettings,
} from "@/modules/notifications";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  getMyChildAttendance,
  getMyChildResults,
  myChildReportCardLink,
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
 * Phase 41 acceptance tests (ADR-0049) on a real, throwaway PostgreSQL database: report cards only from published
 * results, versions, remarks, zip download, private files and parent downloads; term cards; analysis from published
 * results only; teacher scope; tenant isolation.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p41_${process.pid}_${Date.now()}`;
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

const storage = new MockStorage("phase41-test-secret");
const institute: CardInstitute = {
  name: "Institute alpha",
  details: ["Demo Road"],
  timeZone: "Asia/Kolkata",
  logoPath: null,
};
const examKey = (examinationId: string): CardKey => ({ examinationId });

describe("report cards (41)", () => {
  it("are made only from published results: a group not yet published has nothing to generate", async () => {
    const { examId } = await publishedSchoolExam({ publish5B: false });
    const preview = await previewReportCards(
      handle.db,
      owner,
      examKey(examId),
      keyB(),
    );
    expect(preview.unpublishedExams).toEqual([`Unit test ${examCount}`]);
    expect(preview.students).toEqual([]);
    await expect(
      generateReportCards(
        handle.db,
        storage,
        owner,
        { key: examKey(examId), groupKey: keyB() },
        institute,
      ),
    ).rejects.toMatchObject({ reason: "nothing_ready" });
    // The database refuses a card that names a result version which is not current.
    const [p] = await sql<{ id: string }>(
      "select id from result_publications where examination_id = $1 and section_id = $2",
      [examId, ids.secA],
    );
    await withdrawResult(handle.db, owner, {
      publicationId: p!.id,
      reason: "Recheck",
    });
    const [file] = await sql<{ id: string }>(
      `insert into stored_files (tenant_id, storage_key, purpose, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
       values ($1, $2, 'report_card', 'x.pdf', 'application/pdf', 1, $3, $4) returning id`,
      [
        ids.alpha,
        `tenants/${ids.alpha}/report_card/2026/12/${crypto.randomUUID()}.pdf`,
        "a".repeat(64),
        owner.userId,
      ],
    );
    await expect(
      sql(
        `insert into report_cards (tenant_id, examination_id, enrollment_id, student_id, section_id, branch_id, version,
           file_id, sha256, publication_ids, generated_by_user_id)
         values ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10)`,
        [
          ids.alpha,
          examId,
          kids.s1!.enrollmentId,
          kids.s1!.studentId,
          ids.secA,
          ids.north,
          file!.id,
          "b".repeat(64),
          [p!.id],
          owner.userId,
        ],
      ),
    ).rejects.toMatchObject({ constraint: "report_cards_published_only" });
  });

  it("generates one private PDF per student, versions on change, and leaves unchanged cards alone", async () => {
    const { examId } = await publishedSchoolExam();
    const key = examKey(examId);
    const first = await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA() },
      institute,
    );
    expect(first).toEqual({ generated: 2, unchanged: 0, notPublished: 0 });
    const rows = await sql<{
      version: number;
      purpose: string;
      storage_key: string;
      sha256: string;
      file_sha: string;
    }>(
      `select rc.version, f.purpose, f.storage_key, rc.sha256, f.sha256 as file_sha from report_cards rc
         join stored_files f on f.id = rc.file_id where rc.examination_id = $1 order by rc.enrollment_id`,
      [examId],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ version: 1, purpose: "report_card" });
      expect(
        r.storage_key.startsWith(`tenants/${ids.alpha}/report_card/`),
      ).toBe(true);
      expect(r.sha256).toBe(r.file_sha);
      const bytes = await storage.get(r.storage_key);
      expect(Buffer.from(bytes!).subarray(0, 5).toString()).toBe("%PDF-");
    }
    // Again: nothing new.
    expect(
      await generateReportCards(
        handle.db,
        storage,
        owner,
        { key, groupKey: keyA() },
        institute,
      ),
    ).toEqual({ generated: 0, unchanged: 2, notPublished: 0 });
    // A remark (by the class teacher) makes that card out of date; the next run adds version 2 for that student only.
    await saveReportCardRemark(handle.db, teacherA, {
      key,
      groupKey: keyA(),
      enrollmentId: kids.s1!.enrollmentId,
      remark: "बहुत अच्छा — keeps improving.",
    });
    const preview = await previewReportCards(handle.db, teacherA, key, keyA());
    expect(
      preview.students.find((s) => s.enrollmentId === kids.s1!.enrollmentId),
    ).toMatchObject({
      upToDate: false,
      remark: "बहुत अच्छा — keeps improving.",
    });
    expect(
      await generateReportCards(
        handle.db,
        storage,
        owner,
        { key, groupKey: keyA() },
        institute,
      ),
    ).toEqual({ generated: 1, unchanged: 1, notPublished: 0 });
    const [v2] = await sql<{ version: number; remark: string }>(
      "select version, remark from report_cards where examination_id = $1 and enrollment_id = $2 order by version desc limit 1",
      [examId, kids.s1!.enrollmentId],
    );
    expect(v2).toEqual({ version: 2, remark: "बहुत अच्छा — keeps improving." });
    // "Generate all again" makes a new version for everyone.
    expect(
      await generateReportCards(
        handle.db,
        storage,
        owner,
        { key, groupKey: keyA(), regenerate: true },
        institute,
      ),
    ).toMatchObject({ generated: 2 });
    // Cards never change.
    await expect(
      sql("update report_cards set remark = 'x' where examination_id = $1", [
        examId,
      ]),
    ).rejects.toMatchObject({ constraint: "report_cards_frozen" });
    await expect(
      sql("delete from report_cards where examination_id = $1", [examId]),
    ).rejects.toMatchObject({ constraint: "report_cards_frozen" });
    // The run is audited with the actual member; the remark text is not copied into the audit log.
    const audit = await sql<{
      actor_user_id: string;
      new_values: Record<string, unknown>;
    }>(
      "select actor_user_id, new_values from audit_logs where action = 'report_cards.generated' and resource_id = $1",
      [examId],
    );
    expect(audit.every((a) => a.actor_user_id === owner.userId)).toBe(true);
    const remarks = await sql<{ new_values: unknown }>(
      "select new_values from audit_logs where action = 'report_card.remark_saved'",
    );
    expect(JSON.stringify(remarks)).not.toMatch(/बहुत/);
  });

  it("the preview PDF is not stored; the zip holds each student's latest card", async () => {
    const { examId } = await publishedSchoolExam();
    const key = examKey(examId);
    const before = await sql(
      "select id from stored_files where purpose = 'report_card'",
    );
    const one = await previewReportCardPdf(
      handle.db,
      owner,
      { key, groupKey: keyA(), enrollmentId: kids.s1!.enrollmentId },
      institute,
    );
    expect(one.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(
      await sql("select id from stored_files where purpose = 'report_card'"),
    ).toHaveLength(before.length);
    await expect(
      downloadReportCardsZip(handle.db, storage, owner, {
        key,
        groupKey: keyA(),
      }),
    ).rejects.toMatchObject({ reason: "no_cards" });
    await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA() },
      institute,
    );
    await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA(), regenerate: true },
      institute,
    );
    const zip = await downloadReportCardsZip(handle.db, storage, owner, {
      key,
      groupKey: keyA(),
    });
    expect(zip.fileName).toMatch(/\.zip$/);
    // Two files (latest versions only): count local file headers.
    const headers =
      zip.bytes.toString("latin1").split("PK\u0003\u0004").length - 1;
    expect(headers).toBe(2);
    const [audit] = await sql<{ actor_user_id: string }>(
      "select actor_user_id from audit_logs where action = 'report_cards.downloaded' and resource_id = $1",
      [examId],
    );
    expect(audit!.actor_user_id).toBe(owner.userId);
  });

  it("a term card joins several examinations; a student missing one is waiting, not printed", async () => {
    const one = await publishedSchoolExam();
    const two = await publishedSchoolExam({ publish5B: false });
    const { id: templateId } = await createReportCardTemplate(
      handle.db,
      owner,
      {
        name: `Term ${examCount}`,
        examinationIds: [one.examId, two.examId],
        remarksEnabled: true,
        attendanceFrom: shiftDay(TODAY, -30),
        attendanceTo: TODAY,
      },
    );
    const key: CardKey = { templateId };
    expect(
      await generateReportCards(
        handle.db,
        storage,
        owner,
        { key, groupKey: keyA() },
        institute,
      ),
    ).toEqual({ generated: 2, unchanged: 0, notPublished: 0 });
    const b = await previewReportCards(handle.db, owner, key, keyB());
    expect(b.unpublishedExams).toEqual([`Unit test ${examCount}`]);
    expect(b.students.map((s) => s.status)).toEqual(["not_published"]);
    // A school exam and a coaching test cannot share a card.
    const coaching = await makeExam("coaching");
    await expect(
      createReportCardTemplate(handle.db, owner, {
        name: "Mixed",
        examinationIds: [one.examId, coaching.examId],
        remarksEnabled: false,
      }),
    ).rejects.toMatchObject({ reason: "mixed_exams" });
    // Teachers may not set up term cards; the database keeps templates (archive, never delete).
    await expect(
      createReportCardTemplate(handle.db, teacherA, {
        name: "Mine",
        examinationIds: [one.examId],
        remarksEnabled: false,
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      sql("delete from report_card_templates where id = $1", [templateId]),
    ).rejects.toMatchObject({ constraint: "report_card_templates_no_delete" });
  });
});

describe("parents and report cards (41)", () => {
  it("a parent downloads their child's latest card through a short link; never another child's or an old one", async () => {
    const { examId } = await publishedSchoolExam();
    const key = examKey(examId);
    await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA() },
      institute,
    );
    await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA(), regenerate: true },
      institute,
    );
    const parent = await signInAs(ids.g1a!);
    const view = (await getMyChildResults(
      handle.db,
      parent,
      kids.s1!.studentId,
    ))!;
    const cards = view.enrollments.find(
      (e) => e.enrollmentId === kids.s1!.enrollmentId,
    )!.reportCards;
    const mine = cards.find(
      (c) => c.title === `Unit test ${examCount} — Report card`,
    )!;
    expect(mine.version).toBe(2);
    const link = await myChildReportCardLink(
      handle.db,
      storage,
      parent,
      kids.s1!.studentId,
      mine.id,
    );
    expect(link).toMatch(/report_card/);
    // The first version, another child's card, and a card id under the wrong child: nothing.
    const [old] = await sql<{ id: string }>(
      "select id from report_cards where examination_id = $1 and enrollment_id = $2 and version = 1",
      [examId, kids.s1!.enrollmentId],
    );
    expect(
      await myChildReportCardLink(
        handle.db,
        storage,
        parent,
        kids.s1!.studentId,
        old!.id,
      ),
    ).toBeNull();
    const [s2card] = await sql<{ id: string }>(
      "select id from report_cards where examination_id = $1 and enrollment_id = $2 order by version desc limit 1",
      [examId, kids.s2!.enrollmentId],
    );
    expect(
      await myChildReportCardLink(
        handle.db,
        storage,
        parent,
        kids.s1!.studentId,
        s2card!.id,
      ),
    ).toBeNull();
    expect(
      await myChildReportCardLink(
        handle.db,
        storage,
        parent,
        kids.s2!.studentId,
        s2card!.id,
      ),
    ).toBeNull();
    // The download is audited as the parent.
    const [audit] = await sql<{
      actor_user_id: string;
      new_values: { via: string };
    }>(
      "select actor_user_id, new_values from audit_logs where action = 'file.downloaded' order by created_at desc limit 1",
    );
    expect(audit).toMatchObject({
      actor_user_id: parent.userId,
      new_values: { via: "report_card.parent" },
    });
    // Withdrawn results take the card away from parents.
    const [p] = await sql<{ id: string }>(
      "select id from result_publications where examination_id = $1 and section_id = $2 and status in ('published', 'corrected')",
      [examId, ids.secA],
    );
    await withdrawResult(handle.db, owner, {
      publicationId: p!.id,
      reason: "Recheck",
    });
    const after = (await getMyChildResults(
      handle.db,
      parent,
      kids.s1!.studentId,
    ))!;
    expect(
      after.enrollments
        .flatMap((e) => e.reportCards)
        .some((c) => c.id === mine.id),
    ).toBe(false);
    expect(
      await myChildReportCardLink(
        handle.db,
        storage,
        parent,
        kids.s1!.studentId,
        mine.id,
      ),
    ).toBeNull();
  });
});

describe("analysis (41)", () => {
  it("per subject figures per section from published results only; unpublished groups are left out", async () => {
    const { examId } = await publishedSchoolExam({ publish5B: false });
    const analysis = (await getExamAnalysis(handle.db, owner, examId))!;
    expect(analysis.groups.map((g) => g.groupLabel)).toEqual(["Class 5 A"]);
    const a = analysis.groups[0]!;
    // s1: maths 45, science 40; s2: maths 20, science absent.
    expect(
      a.subjects.map((s) => [
        s.subjectName,
        s.averagePercent,
        s.highest,
        s.lowest,
        s.absent,
      ]),
    ).toEqual([
      ["Mathematics", "65", "45", "20", 0],
      ["Science", "80", "40", "40", 1],
    ]);
    expect(a.summary).toMatchObject({ complete: 2 });
  });

  it("compares sections; a teacher sees only the sections they teach; another institute sees nothing", async () => {
    const { examId } = await publishedSchoolExam();
    const all = (await getExamAnalysis(handle.db, owner, examId))!;
    expect(all.groups.map((g) => g.groupLabel)).toEqual([
      "Class 5 A",
      "Class 5 B",
    ]);
    expect(
      all.overall.find((s) => s.subjectName === "Mathematics"),
    ).toMatchObject({
      marked: 3,
      highest: "45",
      lowest: "20",
    });
    const mine = (await getExamAnalysis(handle.db, teacherB, examId))!;
    expect(mine.groups.map((g) => g.groupLabel)).toEqual(["Class 5 B"]);
    expect(mine.limitedToOwnGroups).toBe(true);
    expect(await getExamAnalysis(handle.db, ownerBeta, examId)).toBeNull();
    await expect(
      getExamAnalysis(handle.db, accountant, examId),
    ).rejects.toMatchObject({
      name: "AccessDeniedError",
    });
  });

  it("a student's trend lists published results oldest first with the class average", async () => {
    await publishedSchoolExam();
    const trend = (await getStudentTrend(
      handle.db,
      owner,
      kids.s3!.enrollmentId,
    ))!;
    expect(trend.points.length).toBeGreaterThan(0);
    expect(trend.points.every((p) => p.percent === "65")).toBe(true);
    expect(
      await getStudentTrend(handle.db, teacherA, kids.s3!.enrollmentId),
    ).toBeNull();
    expect(
      await getStudentTrend(handle.db, ownerBeta, kids.s3!.enrollmentId),
    ).toBeNull();
  });
});

describe("scope and isolation (41)", () => {
  it("teachers cannot generate; remarks only for their own section; another institute reaches nothing", async () => {
    const { examId } = await publishedSchoolExam();
    const key = examKey(examId);
    await expect(
      generateReportCards(
        handle.db,
        storage,
        teacherA,
        { key, groupKey: keyA() },
        institute,
      ),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      saveReportCardRemark(handle.db, teacherA, {
        key,
        groupKey: keyB(),
        enrollmentId: kids.s3!.enrollmentId,
        remark: "Not my class",
      }),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
    await expect(
      saveReportCardRemark(handle.db, teacherA, {
        key,
        groupKey: keyA(),
        enrollmentId: kids.s3!.enrollmentId,
        remark: "Wrong student",
      }),
    ).rejects.toMatchObject({ reason: "not_in_group" });
    await expect(
      previewReportCards(handle.db, teacherA, key, keyB()),
    ).rejects.toMatchObject({
      name: "ExaminationNotFoundError",
    });
    await generateReportCards(
      handle.db,
      storage,
      owner,
      { key, groupKey: keyA() },
      institute,
    );
    const [card] = await sql<{ id: string }>(
      "select id from report_cards where examination_id = $1 limit 1",
      [examId],
    );
    expect(
      await reportCardLink(handle.db, storage, teacherA, card!.id),
    ).toMatch(/report_card/);
    expect(
      await reportCardLink(handle.db, storage, teacherB, card!.id),
    ).toBeNull();
    expect(
      await reportCardLink(handle.db, storage, ownerBeta, card!.id),
    ).toBeNull();
    await expect(
      previewReportCards(handle.db, ownerBeta, key, keyA()),
    ).rejects.toMatchObject({
      name: "ExaminationNotFoundError",
    });
    await expect(
      generateReportCards(
        handle.db,
        storage,
        ownerBeta,
        { key, groupKey: keyA() },
        institute,
      ),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
    await expect(
      downloadReportCardsZip(handle.db, storage, ownerBeta, {
        key,
        groupKey: keyA(),
      }),
    ).rejects.toMatchObject({ name: "ExaminationNotFoundError" });
  });
});

// Last in the file: it moves 5A's students to the next class.
describe("old-year records after a promotion (ADR-0088)", () => {
  it("report cards, results, marks and attendance stay; unmarked students leave open lists", async () => {
    const { examId, sheets } = await publishedSchoolExam();
    const key = examKey(examId);
    const group = { key, groupKey: keyA() };
    await generateReportCards(handle.db, storage, owner, group, institute);
    const cards = await sql<{ id: string }>(
      "select id from report_cards where examination_id = $1 order by id",
      [examId],
    );
    const s1 = kids.s1!.enrollmentId;
    const s2 = kids.s2!.enrollmentId;
    const day = { group: { sectionId: ids.secA! }, date: TODAY };
    const done = await openAttendanceSession(handle.db, teacherA, {
      ...day,
      label: "Done",
    });
    await submitAttendanceSession(handle.db, teacherA, done.id, [
      { enrollmentId: s1, status: "present" },
      { enrollmentId: s2, status: "absent" },
    ]);
    const draft = await openAttendanceSession(handle.db, teacherA, {
      ...day,
      label: "Draft",
    });
    await saveAttendanceDraft(handle.db, teacherA, draft.id, [
      { enrollmentId: s1, status: "present" },
    ]);
    const unfinished = await makeExam("school");
    const emptySheet = await openMarkSheet(
      handle.db,
      teacherA,
      unfinished.papers.maths!,
      { sectionId: ids.secA! },
    );
    const parentId = await guardian(kids.s1!.studentId, {
      areas: ["results", "attendance"],
    });
    const parent = await signInAs(parentId);
    const read = async () => ({
      attendance: await getAttendanceSheet(handle.db, owner, done.id),
      sessions: await listSubmittedSessions(handle.db, owner, {
        from: TODAY,
        to: TODAY,
      }),
      marks: await getMarkSheet(handle.db, owner, sheets[0]!),
      analysis: await getExamAnalysis(handle.db, owner, examId),
      trend: await getStudentTrend(handle.db, owner, s1),
      preview: await previewReportCards(handle.db, owner, key, keyA()),
      parentResults: await getMyChildResults(
        handle.db,
        parent,
        kids.s1!.studentId,
      ),
      parentAttendance: await getMyChildAttendance(
        handle.db,
        parent,
        kids.s1!.studentId,
      ),
    });
    const before = await read();
    expect(
      before.parentAttendance!.enrollments.find((e) => e.enrollmentId === s1)!
        .days,
    ).toHaveLength(1);

    const nextYear = (
      await createAcademicYear(handle.db, owner, {
        name: "Next year",
        startsOn: shiftDay(TODAY, 201),
        endsOn: shiftDay(TODAY, 500),
      })
    ).id;
    const class6 = (
      await createSchoolClass(handle.db, owner, {
        branchProgramId: ids.pSchool!,
        name: "Class 6",
      })
    ).id;
    const sixA = (
      await createSchoolSection(handle.db, owner, {
        classId: class6,
        academicYearId: nextYear,
        name: "A",
      })
    ).id;
    expect(
      (
        await promoteSection(handle.db, owner, {
          sectionId: ids.secA!,
          targetSectionId: sixA,
          enrollmentIds: [s1, s2],
        })
      ).promoted,
    ).toBe(2);

    // Everything already recorded reads exactly as before.
    expect(await read()).toEqual(before);
    for (const card of cards)
      expect(await reportCardLink(handle.db, storage, owner, card.id)).toMatch(
        /report_card/,
      );
    expect(
      await generateReportCards(handle.db, storage, owner, group, institute),
    ).toEqual({ generated: 0, unchanged: 2, notPublished: 0 });

    // Unfinished work: only students already marked are still listed.
    const open = await getAttendanceSheet(handle.db, teacherA, draft.id);
    expect(open!.rows.map((r) => r.enrollmentId)).toEqual([s1]);
    const sheet = await getMarkSheet(handle.db, teacherA, emptySheet.id);
    expect(JSON.stringify(sheet)).not.toContain(s1);
    expect(JSON.stringify(sheet)).not.toContain(s2);
  });
});
