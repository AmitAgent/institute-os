import { randomBytes } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { offEmail } from "@/integrations/email/types";
import { MockStorage } from "@/integrations/storage/mock";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import { runJobs } from "@/jobs/runner";
import { correctMarkAction } from "@/app/(admin)/admin/exams/actions";
import { parseEnv } from "@/lib/env";
import { IDLE_FORM_STATE } from "@/modules/organisation/form-state";
import {
  CLASS_TEST_CATEGORIES,
  COACHING_TEST_CATEGORIES,
  SCHOOL_EXAM_CATEGORIES,
  type ExaminationCategory,
} from "@/lib/db/schema";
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
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import {
  addDemoGradeScale,
  addPaper,
  allowClassTestShareAgain,
  approveMarkSheet,
  correctMark,
  createExamination,
  listSharedClassTests,
  openMarkSheet,
  previewClassTestShare,
  publishMarkSheet,
  sheetGroupKey,
  shareClassTest,
  sheetShareView,
  submitMarkSheet,
  updateExamination,
  withdrawClassTestShare,
  withdrawResult,
} from "@/modules/examinations";
import { generateReportCards } from "@/modules/examinations/report-cards";
import {
  saveServiceAccount,
  serviceKeys,
  setServiceAccountEnabled,
} from "@/modules/service-accounts";
import { whatsAppFor } from "@/modules/service-accounts/providers";
import { resolveAccess } from "@/modules/identity-access/access";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  recordOptOut,
  resultHandler,
  saveNotificationSettings,
} from "@/modules/notifications";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import {
  getMyChildClassTests,
  getMyChildResults,
} from "@/modules/parent-portal";
import { createProgram, offerProgramAtBranch } from "@/modules/organisation";
import {
  assignStaffToBranchProgram,
  assignSubstitute,
  assignTeacher,
  createLeaveType,
  decideLeave,
  leaveCover,
  requestLeave,
} from "@/modules/staff";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));
/** The server's settings, so a test can be a server whose institutes need their own WhatsApp account (ADR-0091). */
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));
/** Who is signed in and which database the server actions use. */
const app = vi.hoisted(() => ({
  db: null as unknown,
  access: null as unknown,
}));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getDb: () => app.db,
}));
vi.mock("@/modules/identity-access/context", async (original) => ({
  ...(await original<typeof import("@/modules/identity-access/context")>()),
  requirePermission: async () => app.access,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const SECRETS_KEY = randomBytes(32).toString("base64");
const server = (extra: Record<string, string> = {}) => {
  live.env = parseEnv({
    DATABASE_URL: process.env.DATABASE_URL,
    APP_ENV: "local",
    WHATSAPP_DRIVER: "mock",
    ...extra,
  });
};
const cloud = { WHATSAPP_DRIVER: "cloud", INSTITUTE_SECRETS_KEY: SECRETS_KEY };

/**
 * ADR-0089: a subject teacher shares class-test marks with parents before approval. Who may share and what; one share
 * and one message however often it is pressed; corrections; withdrawal; what a parent sees; and that approval,
 * publication, report cards and term examinations are unchanged.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const kids: Record<string, { enrollmentId: string; studentId: string }> = {};
const parents: Record<string, { id: string; ctx: AccessContext }> = {};
const mock = new MockWhatsApp();
const FLAG = "exams.class_test_share" as const;
const NOON_IST = new Date("2026-12-10T06:30:00Z");
const setSwitch = (enabled: boolean) =>
  setFeatureFlag(db(), w.ctx.owner, { key: FLAG, enabled });

async function enrol(
  name: string,
  group: { sectionId: string } | { batchId: string },
) {
  const o = w.ctx.owner;
  const { id } = await createApplication(db(), o, {
    applicantName: name,
    dateOfBirth: "2015-03-02",
    guardianName: "Applicant Guardian",
    guardianPhone: "90000 54321",
  });
  await confirmNewStudent(db(), o, id);
  await selectBranchProgram(
    db(),
    o,
    id,
    "sectionId" in group ? w.ids.pNorth! : w.ids.pCoaching!,
  );
  await submitApplication(db(), o, id);
  await approveApplication(db(), o, id);
  const { enrollmentId } = await activateApplication(db(), o, id);
  if ("sectionId" in group)
    await placeEnrollmentInSection(db(), o, { enrollmentId, ...group });
  else await assignEnrollmentToBatch(db(), o, { enrollmentId, ...group });
  return { enrollmentId, studentId: await studentOf(enrollmentId) };
}
const studentOf = async (enrollmentId: string) =>
  (
    await w.sql<{ student_id: string }>(
      "select student_id from student_enrollments where id = $1",
      [enrollmentId],
    )
  )[0]!.student_id;

async function parent(
  key: string,
  studentId: string,
  areas: ("results" | "fees")[] = ["results"],
) {
  const o = w.ctx.owner;
  const { id } = await createGuardian(db(), o, {
    fullName: `Parent ${key}`,
    phone: "98765 43210",
  });
  const { id: linkId } = await linkGuardian(db(), o, {
    studentId,
    guardianId: id,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: true,
      permittedAccess: areas,
    },
  });
  await verifyLink(db(), o, linkId, "in_person");
  await saveGuardianNotificationPreferences(
    db(),
    { tenantId: w.ids.alpha!, guardianId: id, actorUserId: o.userId },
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
  const email = `parent.${key.toLowerCase()}@example.in`;
  let userId = "";
  await createGuardianPortalAccess(
    db(),
    o,
    {
      findOrCreateUser: async () => {
        const [u] = await w.sql<{ id: string }>(
          "insert into users (name, email) values ($1, $2) returning id",
          [key, email],
        );
        userId = u!.id;
        return { id: userId, created: true };
      },
      sendSetupLink: async () => {},
    },
    id,
    { email },
  );
  const access = await resolveAccess(db(), { userId, tenantId: w.ids.alpha! });
  if (!access.ok) throw new Error(access.reason);
  parents[key] = { id, ctx: access.context };
}

let count = 0;
const isCoaching = (category: string) =>
  (COACHING_TEST_CATEGORIES as readonly string[]).includes(category);
/**
 * A school examination for class 5 with the 5A maths sheet submitted by teacher A (aarav 45, bhavna 20), or a coaching
 * test for the evening batch with the physics sheet submitted by teacher A (divya 45).
 */
async function exam(
  category: ExaminationCategory = "unit_test",
  o: { submit?: boolean } = {},
) {
  const name = `Test ${++count}`;
  const base = { category, name, gradeScaleId: w.ids.scale! };
  const coaching = isCoaching(category);
  const { id: examId } = await createExamination(
    db(),
    w.ctx.owner,
    coaching
      ? { kind: "coaching", ...base, batchId: w.ids.evening! }
      : {
          kind: "school",
          ...base,
          classId: w.ids.class5!,
          academicYearId: w.ids.year!,
        },
  );
  const { id: paperId } = await addPaper(db(), w.ctx.owner, examId, {
    subjectId: coaching ? w.ids.physics! : w.ids.maths!,
    maxMarks: "50",
    passMarks: "",
    heldOn: "",
  });
  const { id: sheetId } = await openMarkSheet(
    db(),
    w.ctx.teacherA,
    paperId,
    coaching ? { batchId: w.ids.evening! } : { sectionId: w.ids.sec5A! },
  );
  if (o.submit !== false)
    await submit(
      w.ctx.teacherA,
      sheetId,
      coaching ? { divya: "45" } : { aarav: "45", bhavna: "20" },
    );
  return { examId, paperId, sheetId, name, base };
}
const submit = (
  by: AccessContext,
  sheetId: string,
  marks: Record<string, string>,
) =>
  submitMarkSheet(
    db(),
    by,
    sheetId,
    Object.entries(marks).map(([k, v]) => ({
      enrollmentId: kids[k]!.enrollmentId,
      absent: false,
      marks: v,
    })),
  );

const only = (k: string) => [kids[k]!.enrollmentId];
/** Preview, then share what was previewed. */
async function share(
  sheetId: string,
  enrollmentIds: string[] | null = null,
  by = w.ctx.teacherA,
) {
  const { fingerprint } = await previewClassTestShare(db(), by, {
    sheetId,
    enrollmentIds,
  });
  return shareClassTest(db(), by, { sheetId, enrollmentIds, fingerprint });
}
const markId = async (sheetId: string, k: string) =>
  (
    await w.sql<{ id: string }>(
      "select id from marks where mark_sheet_id = $1 and enrollment_id = $2",
      [sheetId, kids[k]!.enrollmentId],
    )
  )[0]!.id;
const correct = async (
  by: AccessContext,
  sheetId: string,
  k: string,
  marks: string,
) =>
  correctMark(db(), by, {
    markId: await markId(sheetId, k),
    absent: false,
    marks,
    reason: "Added up wrongly",
  });
/** What a parent sees for one test. */
const seen = async (p: string, k: string, name: string) =>
  (
    await getMyChildClassTests(db(), parents[p]!.ctx, kids[k]!.studentId)
  ).filter((t) => t.examName === name);
const run = () => {
  const handler = resultHandler(
    { whatsapp: mock, email: offEmail },
    () => NOON_IST,
  );
  return runJobs(db(), {
    "result.whatsapp": handler,
    "result_corrected.whatsapp": handler,
  });
};
const shareRows = (sheetId: string) =>
  w.sql<{ version: number; status: string; marks: string }>(
    "select version, status, marks from class_test_shares where mark_sheet_id = $1 order by enrollment_id, version",
    [sheetId],
  );
/** A direct write, as if the service were bypassed. */
const insertDirectly = (sheetId: string, marks = "45.00", k = "aarav") =>
  w.sql(
    `insert into class_test_shares (tenant_id, mark_sheet_id, examination_subject_id, branch_program_id, branch_id,
       mark_id, enrollment_id, student_id, version, status, absent, marks, max_marks, shared_by_user_id)
     select m.tenant_id, s.id, s.examination_subject_id, s.branch_program_id, s.branch_id, m.id, m.enrollment_id,
       e.student_id, 1, 'shared', false, $3, 50, $4
     from marks m join mark_sheets s on s.id = m.mark_sheet_id join student_enrollments e on e.id = m.enrollment_id
     where s.id = $1 and m.enrollment_id = $2`,
    [sheetId, kids[k]!.enrollmentId, marks, w.ctx.teacherA.userId],
  );

beforeAll(async () => {
  server();
  w = await educationWorld("cts");
  kids.aarav = {
    enrollmentId: w.ids.enrollmentA!,
    studentId: await studentOf(w.ids.enrollmentA!),
  };
  kids.bhavna = await enrol("Bhavna Rao", { sectionId: w.ids.sec5A! });
  kids.chirag = await enrol("Chirag Sen", { sectionId: w.ids.sec5B! });
  await parent("aarav", kids.aarav.studentId);
  await parent("aaravFees", kids.aarav.studentId, ["fees"]);
  await parent("bhavna", kids.bhavna.studentId);
  await parent("bhavnaOut", kids.bhavna.studentId);
  await parent("chirag", kids.chirag.studentId);
  await recordOptOut(db(), w.ctx.owner, {
    guardianId: parents.bhavnaOut!.id,
    channel: "all",
    reason: "",
  });
  w.ids.scale = (await addDemoGradeScale(db(), w.ctx.owner)).id;
  // An evening coaching batch in which teacher A teaches physics.
  const { id: program } = await createProgram(db(), w.ctx.owner, {
    code: "coaching",
    name: "Coaching",
    academicModel: "coaching",
  });
  w.ids.pCoaching = (
    await offerProgramAtBranch(db(), w.ctx.owner, {
      branchId: w.ids.north!,
      programId: program,
    })
  ).id;
  w.ids.physics = (
    await createSubject(db(), w.ctx.owner, {
      branchProgramId: w.ids.pCoaching,
      name: "Physics",
    })
  ).id;
  const { id: courseId } = await createCourse(db(), w.ctx.owner, {
    branchProgramId: w.ids.pCoaching,
    name: "JEE Foundation",
  });
  await linkSubjectToCourse(db(), w.ctx.owner, courseId, w.ids.physics);
  w.ids.evening = (
    await createBatch(db(), w.ctx.owner, {
      courseId,
      name: "Evening",
      slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
    })
  ).id;
  await assignStaffToBranchProgram(db(), w.ctx.owner, {
    staffId: w.ids.staffA!,
    branchProgramId: w.ids.pCoaching,
    startsOn: shiftDay(w.today, -90),
  });
  await assignTeacher(db(), w.ctx.owner, {
    staffId: w.ids.staffA!,
    kind: "subject_teacher",
    batchId: w.ids.evening,
    subjectId: w.ids.physics,
    startsOn: shiftDay(w.today, -30),
  });
  kids.divya = await enrol("Divya Nair", { batchId: w.ids.evening });
  await parent("divya", kids.divya.studentId);
  // Teacher C: class teacher of 5A and its science teacher; taught its maths until yesterday.
  for (const a of [
    { kind: "class_teacher" as const },
    { kind: "subject_teacher" as const, subjectId: w.ids.science! },
    {
      kind: "subject_teacher" as const,
      subjectId: w.ids.maths!,
      endsOn: shiftDay(w.today, -1),
    },
  ])
    await assignTeacher(db(), w.ctx.owner, {
      staffId: w.ids.staffC!,
      sectionId: w.ids.sec5A!,
      startsOn: shiftDay(w.today, -30),
      ...a,
    });
  for (const event of ["result", "result_corrected"])
    await w.sql(
      "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, $2, 'whatsapp', 'hi', $3)",
      [w.ids.alpha, event, `${event}_available`],
    );
  const on = { whatsapp: true, email: false };
  const off = { whatsapp: false, email: false };
  await saveNotificationSettings(db(), w.ctx.owner, {
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
    switches: {
      receipt: off,
      notice: off,
      absence: off,
      absence_corrected: off,
      reminder: off,
      result: on,
      result_corrected: on,
      class_cover: off,
      learning_note: off,
      parent_update: off,
    },
  });
}, 300_000);

afterAll(async () => w?.close());

beforeEach(async () => {
  server();
  mock.reset();
  await setSwitch(true);
  await w.sql(
    "update notification_jobs set status = 'cancelled', locked_at = null, locked_by = null, finished_at = now() where status in ('queued', 'running')",
  );
});

describe("the switch", () => {
  it("is off until the owner turns it on, and blocks preview and share on the server", async () => {
    const { sheetId } = await exam();
    const { fingerprint } = await previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
    await w.sql("delete from institute_feature_flags where key = $1", [FLAG]);
    for (const attempt of [
      () =>
        previewClassTestShare(db(), w.ctx.teacherA, {
          sheetId,
          enrollmentIds: null,
        }),
      () =>
        shareClassTest(db(), w.ctx.teacherA, {
          sheetId,
          enrollmentIds: null,
          fingerprint,
        }),
    ])
      await expect(attempt()).rejects.toMatchObject({
        name: "FeatureOffError",
      });
    expect(await sheetShareView(db(), w.ctx.teacherA, sheetId)).toBeNull();
    await expect(
      setFeatureFlag(db(), w.ctx.teacherA, { key: FLAG, enabled: true }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });

  it("switched off later: unsent first messages stop, shared marks stay, corrections still reach parents", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId, only("aarav"));
    await setSwitch(false);
    await run();
    expect(mock.sent).toHaveLength(0);
    expect(await seen("aarav", "aarav", name)).toHaveLength(1);
    await correct(w.ctx.teacherA, sheetId, "aarav", "41");
    await run();
    expect(mock.sent).toHaveLength(1);
    expect(
      await withdrawClassTestShare(db(), w.ctx.owner, {
        sheetId,
        enrollmentId: null,
        reason: "Wrong paper",
      }),
    ).toMatchObject({ withdrawn: 1 });
  });
});

describe("who may share, and what", () => {
  it("only the subject teacher of that group: not another section's or subject's teacher, class teacher, principal, owner, accountant, parent or another institute", async () => {
    const { sheetId } = await exam();
    const { fingerprint } = await previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
    const c = w.ctx;
    for (const by of [
      c.teacherB,
      c.teacherC,
      c.principal,
      c.owner,
      c.ownerBeta,
      c.accountant,
      c.coordinator,
      parents.aarav!.ctx,
    ])
      for (const attempt of [
        () => previewClassTestShare(db(), by, { sheetId, enrollmentIds: null }),
        () =>
          shareClassTest(db(), by, {
            sheetId,
            enrollmentIds: null,
            fingerprint,
          }),
      ])
        await expect(attempt()).rejects.toMatchObject({
          name: expect.stringMatching(
            /^(AccessDeniedError|MarkSheetUnavailableError)$/,
          ),
        });
    expect(await shareRows(sheetId)).toEqual([]);
    // A student of another section is not on this sheet.
    await expect(share(sheetId, only("chirag"))).rejects.toMatchObject({
      name: "MarkSheetUnavailableError",
    });
  });

  it("a substitute covering the lesson does not share", async () => {
    const { paperId } = await exam("unit_test", { submit: false });
    const { id: sheetId } = await openMarkSheet(db(), w.ctx.teacherB, paperId, {
      sectionId: w.ids.sec5B!,
    });
    await submit(w.ctx.teacherB, sheetId, { chirag: "30" });
    const { id: typeId } = await createLeaveType(db(), w.ctx.owner, {
      name: "Duty",
      yearlyAllowanceDays: "",
    });
    const day = { startsOn: w.today, endsOn: w.today };
    const { id: leaveId } = await requestLeave(db(), w.ctx.teacherB, {
      typeId,
      ...day,
      reason: "Workshop",
    });
    await decideLeave(db(), w.ctx.principal, { leaveId, decision: "approve" });
    const [group] = (await leaveCover(db(), w.ctx.principal, leaveId))!.groups;
    await assignSubstitute(db(), w.ctx.principal, {
      leaveId,
      groupKey: group!.key,
      substituteStaffId: w.ids.staffC!,
      ...day,
    });
    await expect(share(sheetId, null, w.ctx.teacherC)).rejects.toMatchObject({
      name: "MarkSheetUnavailableError",
    });
    // The subject teacher still can.
    expect(await share(sheetId, null, w.ctx.teacherB)).toMatchObject({
      shared: 1,
    });
  });

  it.each(["chapter_test", "weekly_test"] as const)(
    "a coaching %s is shared with its batch's parents",
    async (category) => {
      const { sheetId, name } = await exam(category);
      expect(await share(sheetId)).toMatchObject({ shared: 1, queued: 1 });
      expect(await seen("divya", "divya", name)).toMatchObject([
        { subjectName: "Physics", marks: "45" },
      ]);
    },
  );

  it.each(
    [...SCHOOL_EXAM_CATEGORIES, ...COACHING_TEST_CATEGORIES].filter(
      (c) => !(CLASS_TEST_CATEGORIES as readonly string[]).includes(c),
    ),
  )("%s is refused by the service and by the database", async (category) => {
    const k = isCoaching(category) ? "divya" : "aarav";
    const e = await exam(category);
    await expect(share(e.sheetId)).rejects.toMatchObject({
      reason: "not_class_test",
    });
    await expect(insertDirectly(e.sheetId, "45.00", k)).rejects.toMatchObject({
      constraint: "class_test_shares_class_test_only",
    });
    expect(await sheetShareView(db(), w.ctx.teacherA, e.sheetId)).toBeNull();
    // The teacher gets no way to correct a submitted mark either.
    await expect(
      correct(w.ctx.teacherA, e.sheetId, k, "40"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });

  it("a shared test cannot become a term exam; an unshared one still can", async () => {
    const a = await exam();
    const b = await exam();
    await share(a.sheetId, only("aarav"));
    const change = (e: typeof a) =>
      updateExamination(db(), w.ctx.owner, e.examId, {
        ...e.base,
        category: "term",
      });
    await expect(change(a)).rejects.toMatchObject({
      name: "ExaminationTypeFixedError",
    });
    await expect(
      w.sql("update examinations set category = 'term' where id = $1", [
        a.examId,
      ]),
    ).rejects.toMatchObject({ constraint: "examinations_shared_type_fixed" });
    await change(b);
  });

  it("a draft is not shared, and the database refuses a mark that is not the current one", async () => {
    const { sheetId } = await exam("unit_test", { submit: false });
    await expect(share(sheetId)).rejects.toMatchObject({
      reason: "not_submitted",
    });
    const e = await exam();
    await expect(insertDirectly(e.sheetId, "49.00")).rejects.toMatchObject({
      constraint: "class_test_shares_mark_matches",
    });
  });
});

describe("preview, sharing and messages", () => {
  it("previews without writing, then shares one student; the message has no mark", async () => {
    const { sheetId, name } = await exam();
    const preview = await previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
    expect(preview.counts).toEqual({
      share: 2,
      already: 0,
      leftOut: 0,
      messages: 2,
    });
    expect(
      preview.students.find((s) => s.fullName === "Bhavna Rao")!.skipped,
    ).toEqual(["opted_out"]);
    expect(await shareRows(sheetId)).toEqual([]);

    expect(await share(sheetId, only("aarav"))).toEqual({
      shared: 1,
      already: 0,
      leftOut: 0,
      queued: 1,
    });
    await run();
    expect(mock.sent).toHaveLength(1);
    const text = JSON.stringify(mock.sent[0]);
    expect(text).toContain(name);
    expect(text).toContain("Mathematics");
    const parameters = JSON.stringify(
      (mock.sent[0] as unknown as { parameters: string[] }).parameters,
    );
    expect(parameters).not.toMatch(/45|50|\bA\+?\b/);
    // The rest of the class later: the first student is counted, not repeated.
    expect(await share(sheetId)).toMatchObject({ shared: 1, already: 1 });
  });

  it("a double click, two tabs and a repeat make one share and one message", async () => {
    const { sheetId } = await exam();
    const { fingerprint } = await previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
    const press = () =>
      shareClassTest(db(), w.ctx.teacherA, {
        sheetId,
        enrollmentIds: null,
        fingerprint,
      });
    const results = await Promise.all([press(), press(), press()]);
    expect(results.map((r) => r.shared).sort()).toEqual([0, 0, 2]);
    expect(await press()).toEqual({
      shared: 0,
      already: 2,
      leftOut: 0,
      queued: 0,
    });
    expect(await shareRows(sheetId)).toHaveLength(2);
    await run();
    await run();
    expect(mock.sent).toHaveLength(2);
    // Only the share that did something is audited, with counts and no names or marks.
    const audits = await w.sql<{ actor_user_id: string; new_values: object }>(
      "select actor_user_id, new_values from audit_logs where action = 'class_test.shared' and resource_id = $1",
      [sheetId],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor_user_id: w.ctx.teacherA.userId,
      new_values: { shared: 2, queued: 2, wholeGroup: true },
    });
    expect(JSON.stringify(audits[0]!.new_values)).not.toMatch(
      /Aarav|Bhavna|"marks"/,
    );
  });

  it("a mark changed after the preview is not shared", async () => {
    const { sheetId } = await exam();
    const { fingerprint } = await previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
    await correct(w.ctx.principal, sheetId, "aarav", "44");
    await expect(
      shareClassTest(db(), w.ctx.teacherA, {
        sheetId,
        enrollmentIds: null,
        fingerprint,
      }),
    ).rejects.toMatchObject({ reason: "changed" });
    expect(await shareRows(sheetId)).toEqual([]);
  });
});

describe("an institute without a WhatsApp account", () => {
  const preview = (sheetId: string) =>
    previewClassTestShare(db(), w.ctx.teacherA, {
      sheetId,
      enrollmentIds: null,
    });
  const kind = async () => (await whatsAppFor(db(), w.ids.alpha!)).kind;

  it("the preview counts no messages and says why; sharing queues none; parents still see marks and corrections", async () => {
    server(cloud);
    expect(await kind()).toBe("off");
    const { sheetId, name } = await exam();
    const p = await preview(sheetId);
    expect(p).toMatchObject({
      noWhatsAppAccount: true,
      counts: { share: 2, messages: 0 },
    });
    for (const s of p.students)
      expect(new Set(s.skipped)).toEqual(new Set(["no_whatsapp_account"]));
    expect(await share(sheetId)).toMatchObject({ shared: 2, queued: 0 });
    expect(await seen("aarav", "aarav", name)).toMatchObject([{ marks: "45" }]);

    await correct(w.ctx.teacherA, sheetId, "aarav", "42");
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { marks: "42", corrected: true },
    ]);
    const jobs = await w.sql(
      `select j.id from notification_jobs j join class_test_share_messages m on m.job_id = j.id
         join class_test_shares c on c.id = m.share_id where c.mark_sheet_id = $1`,
      [sheetId],
    );
    expect(jobs).toEqual([]);
    const [row] = await listSharedClassTests(db(), w.ctx.owner);
    expect(row).toMatchObject({
      sheetId,
      visible: 2,
      messages: { waiting: 0 },
    });
  });

  it("agrees with sending: counted with an account, not when it is switched off or is another institute's", async () => {
    server(cloud);
    const { sheetId } = await exam();
    const save = (tenantId: string) =>
      saveServiceAccount(db(), serviceKeys(), tenantId, "whatsapp", {
        accessToken: "made-up-access-token-for-tests",
        phoneNumberId: "100000000000001",
        appSecret: "made-up-app-secret-for-tests",
        verifyToken: "made-up-verify-token-for-tests",
      });
    await save(w.ids.beta!);
    expect(await kind()).toBe("off");
    expect((await preview(sheetId)).noWhatsAppAccount).toBe(true);
    await save(w.ids.alpha!);
    expect(await kind()).not.toBe("off");
    expect(await preview(sheetId)).toMatchObject({
      noWhatsAppAccount: false,
      counts: { messages: 2 },
    });
    await setServiceAccountEnabled(db(), w.ids.alpha!, "whatsapp", false);
    expect(await kind()).toBe("off");
    expect(await preview(sheetId)).toMatchObject({
      noWhatsAppAccount: true,
      counts: { messages: 0 },
    });
  });
});

describe("what a parent sees", () => {
  it("only their own child's mark, with nothing about the class", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId);
    const [t] = await seen("aarav", "aarav", name);
    expect(t).toMatchObject({
      subjectName: "Mathematics",
      marks: "45",
      maxMarks: "50",
      corrected: false,
    });
    expect(Object.keys(t!).join()).not.toMatch(/rank|size|average|total/i);
    expect(await seen("aarav", "bhavna", name)).toEqual([]);
    expect(await seen("chirag", "aarav", name)).toEqual([]);
    // Verified, but the link does not include results.
    expect(await seen("aaravFees", "aarav", name)).toEqual([]);
    // Not a published result.
    const results = await getMyChildResults(
      db(),
      parents.aarav!.ctx,
      kids.aarav!.studentId,
    );
    expect(JSON.stringify(results)).not.toContain(name);
  });
});

describe("corrections", () => {
  it("the teacher corrects their shared mark: a new version, shown and notified once as a correction", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId, only("aarav"));
    await run();
    mock.reset();
    // Not shared yet, so still the approver's to correct; and never another teacher's.
    await expect(
      correct(w.ctx.teacherA, sheetId, "bhavna", "21"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      correct(w.ctx.teacherB, sheetId, "aarav", "21"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });

    await correct(w.ctx.teacherA, sheetId, "aarav", "42");
    expect(await shareRows(sheetId)).toMatchObject([
      { version: 1, status: "superseded", marks: "45.00" },
      { version: 2, status: "corrected", marks: "42.00" },
    ]);
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { marks: "42", corrected: true },
    ]);
    await run();
    await run();
    expect(mock.sent).toHaveLength(1);
    expect(JSON.stringify(mock.sent[0])).toContain("result_corrected");
    expect(await share(sheetId, only("aarav"))).toMatchObject({
      shared: 0,
      already: 1,
      queued: 0,
    });
  });

  it("before the first message went out, only the correction is sent; an approver's correction also reaches parents", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId, only("aarav"));
    await correct(w.ctx.principal, sheetId, "aarav", "39");
    await run();
    expect(mock.sent).toHaveLength(1);
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { marks: "39", corrected: true },
    ]);
  });

  it("the form refuses Absent together with a typed mark: a clear error, what was typed is kept, nothing is saved", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId, only("aarav"));
    app.db = db();
    app.access = w.ctx.teacherA;
    const send = async (fields: Record<string, string>) => {
      const form = new FormData();
      form.set("markId", await markId(sheetId, "aarav"));
      form.set("reason", "Added up wrongly");
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      return correctMarkAction(IDLE_FORM_STATE, form);
    };
    const saved = async () => ({
      marks: await w.sql(
        "select absent, marks_obtained, correction_id from marks where mark_sheet_id = $1 order by id",
        [sheetId],
      ),
      corrections: await w.sql(
        "select id from mark_corrections where mark_sheet_id = $1",
        [sheetId],
      ),
      shares: await shareRows(sheetId),
      jobs: await w.sql(
        "select id, status from notification_jobs where tenant_id = $1 order by id",
        [w.ids.alpha],
      ),
      audit: await w.sql(
        "select id from audit_logs where resource_id = $1 order by id",
        [sheetId],
      ),
    });
    const before = await saved();
    for (const marks of ["42", "0", "abc"])
      expect(await send({ absent: "on", marks })).toMatchObject({
        status: "error",
        fieldErrors: { marks: expect.any(String) },
        values: { absent: "on", marks },
      });
    expect(await send({ absent: "on", marks: "42" })).toMatchObject({
      fieldErrors: {
        marks:
          "You ticked Absent and also entered marks. Clear the marks, or untick Absent.",
      },
    });
    expect(await saved()).toEqual(before);
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { marks: "45", absent: false, corrected: false },
    ]);

    // Either one alone still works.
    expect(await send({ marks: "42" })).toMatchObject({ status: "success" });
    expect(await send({ absent: "on", marks: " " })).toMatchObject({
      status: "success",
    });
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { marks: null, absent: true, corrected: true },
    ]);
  });

  it("after approval the teacher can no longer correct", async () => {
    const { sheetId } = await exam();
    await share(sheetId);
    await approveMarkSheet(db(), w.ctx.principal, sheetId);
    await expect(
      correct(w.ctx.teacherA, sheetId, "aarav", "42"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });
});

describe("withdrawing", () => {
  it("owner or principal, with a reason: hidden at once, unsent messages stopped, no resharing until allowed", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId);
    for (const by of [
      w.ctx.teacherA,
      w.ctx.ownerBeta,
      w.ctx.accountant,
      w.ctx.coordinatorSouth,
    ])
      await expect(
        withdrawClassTestShare(db(), by, {
          sheetId,
          enrollmentId: null,
          reason: "Wrong paper",
        }),
      ).rejects.toMatchObject({
        name: expect.stringMatching(
          /^(AccessDeniedError|MarkSheetUnavailableError)$/,
        ),
      });
    await expect(
      withdrawClassTestShare(db(), w.ctx.principal, {
        sheetId,
        enrollmentId: null,
        reason: " ",
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(
      await withdrawClassTestShare(db(), w.ctx.principal, {
        sheetId,
        enrollmentId: null,
        reason: "Wrong paper",
      }),
    ).toEqual({ withdrawn: 2, messagesCancelled: 2 });
    expect(await seen("aarav", "aarav", name)).toEqual([]);
    await run();
    expect(mock.sent).toHaveLength(0);
    await expect(share(sheetId)).rejects.toMatchObject({ reason: "withdrawn" });

    await expect(
      allowClassTestShareAgain(db(), w.ctx.teacherA, sheetId),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await allowClassTestShareAgain(db(), w.ctx.owner, sheetId);
    expect(await seen("aarav", "aarav", name)).toEqual([]);
    // Nobody was told the first time, so they are told now.
    expect(await share(sheetId)).toMatchObject({ shared: 2, queued: 2 });
    expect(await seen("aarav", "aarav", name)).toHaveLength(1);
    const actions = await w.sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 and action like 'class_test.%' order by created_at",
      [sheetId],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "class_test.shared",
      "class_test.withdrawn",
      "class_test.sharing_allowed",
      "class_test.shared",
    ]);
  });

  it("one student only; sharing the same mark again does not message a parent already told", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId);
    await run();
    mock.reset();
    await withdrawClassTestShare(db(), w.ctx.owner, {
      sheetId,
      enrollmentId: kids.aarav!.enrollmentId,
      reason: "Paper is being rechecked",
    });
    expect(await seen("aarav", "aarav", name)).toEqual([]);
    expect(await seen("bhavna", "bhavna", name)).toHaveLength(1);
    expect(await share(sheetId)).toMatchObject({ shared: 0, leftOut: 1 });
    await allowClassTestShareAgain(db(), w.ctx.owner, sheetId);
    expect(await share(sheetId)).toMatchObject({ shared: 1, queued: 0 });
    expect(await seen("aarav", "aarav", name)).toMatchObject([
      { corrected: false },
    ]);
  });

  it("the owner's list shows what was shared; other branches, institutes and teachers do not see it", async () => {
    const { sheetId, name } = await exam();
    await share(sheetId);
    const [row] = await listSharedClassTests(db(), w.ctx.owner);
    expect(row).toMatchObject({
      sheetId,
      examName: name,
      subjectName: "Mathematics",
      groupLabel: "Class 5 A",
      sharedBy: "a",
      visible: 2,
      withdrawn: 0,
      // Not messaged: the fees-only parent and the one who opted out.
      messages: { waiting: 2, skipped: 2 },
    });
    expect(row!.lastSharedAt).toBeInstanceOf(Date);
    expect(await listSharedClassTests(db(), w.ctx.ownerBeta)).toEqual([]);
    await expect(
      listSharedClassTests(db(), w.ctx.teacherA),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });

  it("the database keeps shares as they were: no edit, no delete, no return from withdrawn", async () => {
    const { sheetId } = await exam();
    await share(sheetId, only("aarav"));
    const where = `where mark_sheet_id = '${sheetId}'`;
    await expect(
      w.sql(`update class_test_shares set marks = 50 ${where}`),
    ).rejects.toMatchObject({ constraint: "class_test_shares_frozen" });
    await expect(
      w.asOwner(`delete from class_test_shares ${where}`),
    ).rejects.toMatchObject({ constraint: "results_never_deleted" });
    await withdrawClassTestShare(db(), w.ctx.owner, {
      sheetId,
      enrollmentId: null,
      reason: "Wrong paper",
    });
    await expect(
      w.sql(`update class_test_shares set status = 'shared' ${where}`),
    ).rejects.toThrow();
  });
});

describe("approval, publication and report cards stay as they were", () => {
  const institute = {
    name: "Institute alpha",
    details: ["Demo Road"],
    timeZone: "Asia/Kolkata",
    logoPath: null,
  };
  it("a shared test needs approval by someone else, joins report cards only once published, with the corrected mark", async () => {
    const { examId, sheetId, name } = await exam();
    await share(sheetId);
    await correct(w.ctx.teacherA, sheetId, "aarav", "42");
    const status = async () =>
      (
        await w.sql<{ status: string }>(
          "select status from mark_sheets where id = $1",
          [sheetId],
        )
      )[0]!.status;
    expect(await status()).toBe("submitted");
    await expect(
      approveMarkSheet(db(), w.ctx.teacherA, sheetId),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });

    const storage = new MockStorage("class-test-share-secret");
    const groupKey = sheetGroupKey({ sectionId: w.ids.sec5A! });
    const cards = () =>
      generateReportCards(
        db(),
        storage,
        w.ctx.owner,
        { key: { examinationId: examId }, groupKey },
        institute,
      );
    const cardCount = async () =>
      (
        await w.sql<{ n: number }>(
          "select count(*)::int as n from report_cards where examination_id = $1",
          [examId],
        )
      )[0]!.n;
    await cards().catch(() => undefined);
    expect(await cardCount()).toBe(0);

    await approveMarkSheet(db(), w.ctx.principal, sheetId);
    await publishMarkSheet(db(), w.ctx.owner, sheetId);
    expect(await cards()).toMatchObject({ generated: 2 });
    expect(await cardCount()).toBe(2);

    // Parents now see the released result, once, with the corrected mark.
    expect(await seen("aarav", "aarav", name)).toEqual([]);
    const results = JSON.stringify(
      await getMyChildResults(db(), parents.aarav!.ctx, kids.aarav!.studentId),
    );
    expect(results).toContain(name);
    expect(results).toMatch(/"42(\.00)?"/);
    expect(results).not.toMatch(/"45(\.00)?"/);

    await expect(share(sheetId)).rejects.toMatchObject({ reason: "released" });
    // A correction after release follows ADR-0048: no new share version.
    const before = await shareRows(sheetId);
    await correct(w.ctx.owner, sheetId, "aarav", "43");
    expect(await shareRows(sheetId)).toEqual(before);
    // Withdrawing the released result does not bring the share back.
    const [publication] = await w.sql<{ id: string }>(
      "select id from result_publications where examination_id = $1 and status in ('published', 'corrected')",
      [examId],
    );
    await withdrawResult(db(), w.ctx.owner, {
      publicationId: publication!.id,
      reason: "Paper disputed",
    });
    expect(await seen("aarav", "aarav", name)).toEqual([]);
  });
});
