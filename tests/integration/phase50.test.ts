import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { offEmail } from "@/integrations/email/types";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import { runJobs } from "@/jobs/runner";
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
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  coverHandler,
  saveNotificationSettings,
} from "@/modules/notifications";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  assignStaffToBranchProgram,
  assignSubstitute,
  assignTeacher,
  cancelLeave,
  coverNoticeSummaries,
  createLeaveType,
  createStaff,
  decideLeave,
  institutionToday,
  leaveCover,
  linkStaffAccount,
  requestLeave,
  sendCoverNotices,
} from "@/modules/staff";
import { classChangesForGroups } from "@/modules/student-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { templateClause } from "./template-db";

/**
 * Phase 50 acceptance tests (ADR-0058) on a real, throwaway PostgreSQL database: class changes from live substitute
 * cover in the portals, the "Tell parents" button (off by default, once per guardian, guardian choices respected,
 * leave.decide in the branch only), the message never naming the absent teacher, and a cancelled leave removing the
 * change and stopping unsent messages.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p50_${process.pid}_${Date.now()}`;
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
const kids: Record<string, string> = {};
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;
let teacherA: AccessContext;
let TODAY: string;
let TOMORROW: string;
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
  await sql(
    "insert into tenant_settings (tenant_id, timezone) values ($1, 'Asia/Kolkata')",
    [row!.id],
  );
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
async function teacher(email: string, fullName: string) {
  const context = await member(ids.alpha!, email, "teacher");
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName,
    homeBranchId: ids.north!,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, staffId, context.membershipId);
  await assignStaffToBranchProgram(handle.db, owner, {
    staffId,
    branchProgramId: ids.pSchool!,
    startsOn: shiftDay(TODAY, -90),
  });
  return { context, staffId };
}
let child = 0;
async function enrol(sectionId: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: `Cover Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, ids.pSchool!);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  await placeEnrollmentInSection(handle.db, owner, { enrollmentId, sectionId });
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return row!.student_id;
}
let guardianCount = 0;
async function guardian(studentId: string, areas: string[]) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Phase50 Parent ${++guardianCount}`,
    phone: "98765 43210",
  });
  const { id: linkId } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: true,
      permittedAccess: areas as ["notices"],
    },
  });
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
const coverSwitch = (on: boolean) =>
  saveNotificationSettings(handle.db, owner, {
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
    absenceMode: "off",
    switches: {
      receipt: { whatsapp: true, email: false },
      notice: { whatsapp: true, email: false },
      absence: { whatsapp: false, email: false },
      absence_corrected: { whatsapp: false, email: false },
      reminder: { whatsapp: false, email: false },
      result: { whatsapp: false, email: false },
      result_corrected: { whatsapp: false, email: false },
      class_cover: { whatsapp: on, email: false },
      learning_note: { whatsapp: true, email: false },
      parent_update: { whatsapp: true, email: false },
    },
  });
const run = () =>
  runJobs(handle.db, {
    "class_cover.whatsapp": coverHandler(
      { whatsapp: mock, email: offEmail },
      () => new Date(`${TODAY}T06:30:00Z`), // noon in India
    ),
  });
const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

/** Approves a leave of teacher A over `days` from tomorrow and assigns teacher B for 5A maths. */
async function coveredLeave(fromOffset: number) {
  const startsOn = shiftDay(TODAY, fromOffset);
  const { id: leaveId } = await requestLeave(handle.db, teacherA, {
    typeId: ids.duty!,
    startsOn,
    endsOn: shiftDay(startsOn, 1),
    reason: "Exam duty",
  });
  await decideLeave(handle.db, principal, { leaveId, decision: "approve" });
  const cover = await leaveCover(handle.db, principal, leaveId);
  const group = cover!.groups.find(
    (g) => g.sectionId === ids.secA && g.subjectId === ids.maths,
  )!;
  const { id: assignmentId } = await assignSubstitute(handle.db, principal, {
    leaveId,
    groupKey: group.key,
    substituteStaffId: ids.staffB!,
  });
  return { leaveId, assignmentId, startsOn };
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
  TOMORROW = shiftDay(TODAY, 1);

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
  ids.pSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: school,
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
  principal = await member(ids.alpha, "principal@example.in", "principal");
  const a = await teacher("teacher-a@example.in", "Absent Teacher");
  const b = await teacher("teacher-b@example.in", "Cover Teacher");
  teacherA = a.context;
  ids.staffA = a.staffId;
  ids.staffB = b.staffId;
  await assignTeacher(handle.db, owner, {
    staffId: a.staffId,
    kind: "subject_teacher",
    sectionId: ids.secA,
    subjectId: ids.maths,
    startsOn: shiftDay(TODAY, -60),
  });
  // Teacher A takes maths in 5A every day of the week, published, so any leave day has a period.
  for (let w = 1; w <= 7; w += 1)
    await sql(
      "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, staff_id, weekday, starts_at, ends_at, created_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, '09:00', '09:40', $8)",
      [
        ids.alpha,
        ids.pSchool,
        ids.north,
        ids.secA,
        ids.maths,
        a.staffId,
        w,
        owner.userId,
      ],
    );
  await sql(
    "update timetable_slots set status = 'published', published_by_user_id = $1, published_at = now() where tenant_id = $2",
    [owner.userId, ids.alpha],
  );
  ids.duty = (
    await createLeaveType(handle.db, owner, {
      name: "On duty",
      yearlyAllowanceDays: "",
    })
  ).id;
  kids.s1 = await enrol(ids.secA);
  kids.s2 = await enrol(ids.secA);
  kids.s3 = await enrol(ids.secB);
  ids.g1 = await guardian(kids.s1, ["notices"]);
  ids.g2 = await guardian(kids.s2, ["attendance"]); // no notices: never told
  ids.g3 = await guardian(kids.s3, ["notices"]); // 5B: not affected
  await sql(
    "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, 'class_cover', 'whatsapp', 'hi', 'class_cover')",
    [ids.alpha],
  );
}, 240_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

beforeEach(() => mock.reset());

describe("class changes in the portals (50)", () => {
  it("shows covered periods of the student's own groups only, and drops them when the leave is cancelled", async () => {
    const { leaveId } = await coveredLeave(1);
    const changes = await classChangesForGroups(
      handle.db,
      ids.alpha!,
      { sectionIds: [ids.secA!], batchIds: [] },
      TODAY,
    );
    expect(changes.map((c) => c.day)).toEqual([TOMORROW, shiftDay(TODAY, 2)]);
    expect(changes[0]).toMatchObject({
      weekday: isoWeekday(TOMORROW),
      startsAt: "09:00",
      endsAt: "09:40",
      groupName: "Class 5 A",
      subjectName: "Mathematics",
      substituteName: "Cover Teacher",
    });
    expect(JSON.stringify(changes)).not.toContain("Absent Teacher");
    expect(
      await classChangesForGroups(
        handle.db,
        ids.alpha!,
        { sectionIds: [ids.secB!], batchIds: [] },
        TODAY,
      ),
    ).toEqual([]);
    // Another institute sees nothing of it.
    expect(
      await classChangesForGroups(
        handle.db,
        ids.beta!,
        { sectionIds: [ids.secA!], batchIds: [] },
        TODAY,
      ),
    ).toEqual([]);
    await cancelLeave(handle.db, principal, leaveId);
    expect(
      await classChangesForGroups(
        handle.db,
        ids.alpha!,
        { sectionIds: [ids.secA!], batchIds: [] },
        TODAY,
      ),
    ).toEqual([]);
  });
});

describe("telling parents (50)", () => {
  it("is off by default, needs leave.decide in the branch, and tells each guardian who allows notices once", async () => {
    const { leaveId, assignmentId } = await coveredLeave(10);
    await expect(
      sendCoverNotices(handle.db, principal, assignmentId),
    ).rejects.toMatchObject({ reason: "no_channel" });
    await coverSwitch(true);
    await expect(
      sendCoverNotices(handle.db, teacherA, assignmentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      sendCoverNotices(handle.db, ownerBeta, assignmentId),
    ).rejects.toMatchObject({ reason: "not_found" });

    expect(await sendCoverNotices(handle.db, principal, assignmentId)).toEqual({
      queued: 1,
      skipped: 1,
      already: 0,
    });
    // Pressing again (or concurrently) queues nobody twice.
    const again = await Promise.all([
      sendCoverNotices(handle.db, principal, assignmentId),
      sendCoverNotices(handle.db, owner, assignmentId),
    ]);
    for (const r of again)
      expect(r).toEqual({ queued: 0, skipped: 1, already: 1 });
    const rows = await sql<{
      guardian_id: string;
      status: string;
      skip_reason: string | null;
      idempotency_key: string;
    }>(
      "select guardian_id, status, skip_reason, idempotency_key from class_cover_notices where teacher_assignment_id = $1 order by status",
      [assignmentId],
    );
    expect(rows).toEqual([
      {
        guardian_id: ids.g1,
        status: "queued",
        skip_reason: null,
        idempotency_key: `class_cover:${assignmentId}:${kids.s1}:${ids.g1}`,
      },
      {
        guardian_id: ids.g2,
        status: "skipped",
        skip_reason: "no_notice_access",
        idempotency_key: `class_cover:${assignmentId}:${kids.s2}:${ids.g2}`,
      },
    ]);

    await run();
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.template).toBe("class_cover");
    const [studentName] = (
      await sql<{ full_name: string }>(
        "select full_name from students where id = $1",
        [kids.s1],
      )
    ).map((r) => r.full_name);
    expect(mock.sent[0]!.parameters).toEqual([
      studentName,
      "Class 5 A Mathematics",
      expect.stringContaining("–"),
      "Cover Teacher",
      "Institute alpha",
    ]);
    expect(JSON.stringify(mock.sent)).not.toContain("Absent Teacher");
    expect(JSON.stringify(mock.sent)).not.toContain("Exam duty");
    const summary = await coverNoticeSummaries(handle.db, ids.alpha!, [
      assignmentId,
    ]);
    expect(summary.get(assignmentId)).toEqual({
      queued: 0,
      sent: 1,
      delivered: 0,
      failed: 0,
      not_sent: 1,
    });
    const audits = await sql(
      "select 1 from audit_logs where action = 'substitute.parents_told' and resource_id = $1",
      [assignmentId],
    );
    expect(audits).toHaveLength(3);
    await cancelLeave(handle.db, principal, leaveId);
  });

  it("a cancelled leave stops unsent messages and refuses new ones", async () => {
    await coverSwitch(true);
    const { leaveId, assignmentId } = await coveredLeave(20);
    expect(
      await sendCoverNotices(handle.db, principal, assignmentId),
    ).toMatchObject({ queued: 1 });
    await cancelLeave(handle.db, principal, leaveId);
    await run();
    expect(mock.sent).toHaveLength(0);
    const [job] = await sql<{ last_error_code: string }>(
      "select j.last_error_code from class_cover_notices n join notification_jobs j on j.id = n.job_id where n.teacher_assignment_id = $1",
      [assignmentId],
    );
    expect(job!.last_error_code).toBe("cover_ended");
    await expect(
      sendCoverNotices(handle.db, principal, assignmentId),
    ).rejects.toMatchObject({ reason: "not_found" });
  });

  it("the database keeps each message's cover, student, guardian and key, and never deletes one", async () => {
    const [row] = await sql<{ id: string }>(
      "select id from class_cover_notices limit 1",
    );
    await expect(
      sql("update class_cover_notices set guardian_id = $2 where id = $1", [
        row!.id,
        ids.g3,
      ]),
    ).rejects.toThrow(/keeps its cover/);
    await expect(
      sql("delete from class_cover_notices where id = $1", [row!.id]),
    ).rejects.toThrow(/never deleted/);
  });
});
