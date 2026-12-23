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
  AbsenceAlertsRefusedError,
  AttendanceSessionNotFoundError,
  alertState,
  correctAttendanceMark,
  getAbsencePanel,
  listSessionAlertRows,
  openAttendanceSession,
  sendAbsenceAlerts,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  absenceHandler,
  recordOptOut,
  saveNotificationSettings,
  type Switches,
} from "@/modules/notifications";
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
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { templateClause } from "./template-db";

/**
 * Phase 39 acceptance tests (ADR-0047) on a real, throwaway PostgreSQL database: absent only, opted-out and unverified
 * skipped, one job per guardian however often the button is pressed, teacher scope, tenant isolation, the off, button
 * and auto modes, the correction message, and what the database refuses.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p39_${process.pid}_${Date.now()}`;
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
let teacherA: AccessContext; // class teacher of 5A
let teacherB: AccessContext; // class teacher of 5B only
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
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

let child = 0;
async function enrol(sectionId: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: `Absent Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, ids.pair!);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  await placeEnrollmentInSection(handle.db, owner, { enrollmentId, sectionId });
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

let guardianCount = 0;
async function guardian(
  studentId: string,
  o: { verified?: boolean; phone?: string } = {},
) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Phase39 Parent ${++guardianCount}`,
    phone: o.phone ?? "98765 43210",
  });
  const { id: linkId } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "father",
      isPrimaryContact: false,
      mayReceiveMessages: true,
      permittedAccess: ["attendance"],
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

const switches = (absence: boolean, corrected = false): Switches => ({
  receipt: { whatsapp: true, email: false },
  notice: { whatsapp: true, email: false },
  absence: { whatsapp: absence, email: false },
  absence_corrected: { whatsapp: corrected, email: false },
  reminder: { whatsapp: false, email: false },
  result: { whatsapp: false, email: false },
  result_corrected: { whatsapp: false, email: false },
  class_cover: { whatsapp: false, email: false },
  learning_note: { whatsapp: true, email: false },
  parent_update: { whatsapp: true, email: false },
});
const settings = (
  mode: "off" | "button" | "auto",
  absence = true,
  corrected = false,
  context = owner,
) =>
  saveNotificationSettings(handle.db, context, {
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
    absenceMode: mode,
    switches: switches(absence, corrected),
  });

let labels = 0;
/** Opens and submits a register for 5A with the given marks (default: everyone present). */
async function register(
  marks: Partial<Record<string, "present" | "absent" | "late" | "leave">>,
  by = teacherA,
) {
  const { id } = await openAttendanceSession(handle.db, by, {
    group: { sectionId: ids.secA! },
    date: TODAY,
    label: `Period ${++labels}`,
  });
  await submitAttendanceSession(
    handle.db,
    by,
    id,
    ["s1", "s2", "s3", "s4"].map((k) => ({
      enrollmentId: kids[k]!.enrollmentId,
      status: marks[k] ?? "present",
    })),
  );
  return id;
}
const run = () =>
  runJobs(handle.db, {
    "absence.whatsapp": absenceHandler(
      { whatsapp: mock, email: offEmail },
      () => NOON_IST,
    ),
    "absence_corrected.whatsapp": absenceHandler(
      { whatsapp: mock, email: offEmail },
      () => NOON_IST,
    ),
  });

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
  owner = (await resolveAccess(handle.db, {
    userId: ownerAlphaId,
    tenantId: ids.alpha,
  }).then((r) => (r.ok ? r.context : null)))!;
  ownerBeta = (await resolveAccess(handle.db, {
    userId: ownerBetaId,
    tenantId: ids.beta,
  }).then((r) => (r.ok ? r.context : null)))!;
  TODAY = await institutionToday(handle.db, ids.alpha);

  const branch = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  const program = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pair = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: branch,
      programId: program,
    })
  ).id;
  const year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  const cls = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pair,
      name: "Class 5",
    })
  ).id;
  ids.secA = (
    await createSchoolSection(handle.db, owner, {
      classId: cls,
      academicYearId: year,
      name: "A",
    })
  ).id;
  ids.secB = (
    await createSchoolSection(handle.db, owner, {
      classId: cls,
      academicYearId: year,
      name: "B",
    })
  ).id;

  principal = await member(ids.alpha, "principal@example.in", "principal");
  teacherA = await member(ids.alpha, "teacher-a@example.in", "teacher");
  teacherB = await member(ids.alpha, "teacher-b@example.in", "teacher");
  accountant = await member(ids.alpha, "accounts@example.in", "accountant");
  for (const [ctx, sectionId] of [
    [teacherA, ids.secA],
    [teacherB, ids.secB],
  ] as const) {
    const { id: staffId } = await createStaff(handle.db, owner, {
      fullName: `Teacher ${Math.random().toString(36).slice(2, 8)}`,
      homeBranchId: branch,
      employmentStatus: "active",
    });
    await linkStaffAccount(handle.db, owner, staffId, ctx.membershipId);
    await assignStaffToBranchProgram(handle.db, owner, {
      staffId,
      branchProgramId: ids.pair,
      startsOn: shiftDay(TODAY, -90),
    });
    await assignTeacher(handle.db, owner, {
      staffId,
      kind: "class_teacher",
      sectionId,
      startsOn: shiftDay(TODAY, -60),
    });
  }

  for (const k of ["s1", "s2", "s3", "s4"]) kids[k] = await enrol(ids.secA);
  // s1: two verified parents. s2: one verified, one unverified. s3: opted out. s4: a number WhatsApp cannot reach.
  ids.g1a = await guardian(kids.s1!.studentId);
  ids.g1b = await guardian(kids.s1!.studentId);
  ids.g2 = await guardian(kids.s2!.studentId);
  ids.g2u = await guardian(kids.s2!.studentId, { verified: false });
  ids.g3 = await guardian(kids.s3!.studentId);
  await recordOptOut(handle.db, owner, {
    guardianId: ids.g3,
    channel: "all",
    reason: "",
  });
  ids.g4 = await guardian(kids.s4!.studentId, { phone: "58765 43210" });
  for (const event of ["absence", "absence_corrected"])
    await sql(
      "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, $2, 'whatsapp', 'hi', $3)",
      [ids.alpha, event, `${event}_alert`],
    );
}, 240_000);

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

const alerts = (sessionId: string) =>
  listSessionAlertRows(handle.db, ids.alpha!, sessionId);

describe("modes (39)", () => {
  it("off: the button is refused and submitting queues nothing", async () => {
    await settings("off");
    const id = await register({ s1: "absent" });
    expect(await alerts(id)).toEqual([]);
    await expect(
      sendAbsenceAlerts(handle.db, teacherA, id),
    ).rejects.toMatchObject({ reason: "mode_off" });
    const panel = await getAbsencePanel(handle.db, teacherA, id);
    expect(panel).toMatchObject({ mode: "off", canSend: false });
  });

  it("button: nothing on submit; the button queues for absent students only", async () => {
    await settings("button");
    const id = await register({
      s1: "absent",
      s2: "late",
      s3: "leave",
    });
    expect(await alerts(id)).toEqual([]);
    const result = await sendAbsenceAlerts(handle.db, teacherA, id);
    expect(result).toEqual({ queued: 2, skipped: 0, already: 0 });
    const rows = await alerts(id);
    expect(rows.map((r) => r.guardianId).sort()).toEqual(
      [ids.g1a, ids.g1b].sort(),
    );
    expect(
      rows.every(
        (r) =>
          r.idempotencyKey ===
          `absence:${id}:${kids.s1!.enrollmentId}:${r.guardianId}`,
      ),
    ).toBe(true);
    const [stamp] = await sql<{ by: string; at: Date }>(
      "select absence_alerts_sent_by_user_id as by, absence_alerts_sent_at as at from attendance_sessions where id = $1",
      [id],
    );
    expect(stamp!.by).toBe(teacherA.userId);
    expect(stamp!.at).not.toBeNull();

    expect(await run()).toMatchObject({ succeeded: 2 });
    expect(mock.sent).toHaveLength(2);
    expect(mock.sent[0]!.template).toBe("absence_alert");
    expect(mock.sent[0]!.parameters).toEqual([
      "Absent Child 01",
      expect.any(String),
      "Class 5 A",
      "Institute alpha",
    ]);
    const panel = await getAbsencePanel(handle.db, teacherA, id);
    expect(panel!.absent).toHaveLength(1);
    expect(panel!.lines[kids.s1!.enrollmentId]!.map((l) => l.state)).toEqual([
      "sent",
      "sent",
    ]);
    expect(panel!.preview).toContain("अनुपस्थित");
  });

  it("auto: submitting queues at once, as the submitter", async () => {
    await settings("auto");
    const id = await register({ s2: "absent" });
    const rows = await alerts(id);
    // s2's verified parent is queued; the unverified one is recorded as skipped.
    expect(
      rows.map((r) => [r.guardianId, r.status, r.skipReason]).sort(),
    ).toEqual(
      [
        [ids.g2, "queued", null],
        [ids.g2u, "skipped", "unverified"],
      ].sort(),
    );
    expect(rows.every((r) => r.createdByUserId === teacherA.userId)).toBe(true);
    const [audit] = await sql<{ v: { auto: boolean } }>(
      "select new_values as v from audit_logs where action = 'attendance.absence_alerts_sent' and resource_id = $1",
      [id],
    );
    expect(audit!.v.auto).toBe(true);
  });

  it("button with the Absence switch off is refused clearly", async () => {
    await settings("button", false);
    const id = await register({ s1: "absent" });
    await expect(sendAbsenceAlerts(handle.db, owner, id)).rejects.toMatchObject(
      { reason: "no_channel" },
    );
  });
});

describe("recipients and idempotency (39)", () => {
  it("opted-out, unverified and unreachable guardians are skipped and shown so", async () => {
    await settings("button");
    const id = await register({ s2: "absent", s3: "absent", s4: "absent" });
    const result = await sendAbsenceAlerts(handle.db, principal, id);
    expect(result).toEqual({ queued: 1, skipped: 3, already: 0 });
    const panel = await getAbsencePanel(handle.db, principal, id);
    const state = (k: string) =>
      panel!.lines[kids[k]!.enrollmentId]!.map((l) => l.state).sort();
    expect(state("s2")).toEqual(["not_sent", "queued"]);
    expect(state("s3")).toEqual(["opted_out"]);
    expect(state("s4")).toEqual(["no_whatsapp_number"]);
    await run();
    expect(mock.sent.map((s) => s.to)).toEqual(["919876543210"]);
  });

  it("double clicks, concurrent clicks and job re-runs give one message per guardian", async () => {
    await settings("button");
    const id = await register({ s1: "absent" });
    const [a, b] = await Promise.all([
      sendAbsenceAlerts(handle.db, teacherA, id),
      sendAbsenceAlerts(handle.db, owner, id),
    ]);
    expect(a.queued + b.queued).toBe(2);
    expect(a.already + b.already).toBe(2);
    expect(await sendAbsenceAlerts(handle.db, teacherA, id)).toEqual({
      queued: 0,
      skipped: 0,
      already: 2,
    });
    const [jobs] = await sql<{ n: number }>(
      "select count(*)::int as n from notification_jobs j join absence_alerts a on a.job_id = j.id where a.session_id = $1",
      [id],
    );
    expect(jobs!.n).toBe(2);
    // The first send stamps the register; later ones keep the first stamp.
    const [stamp] = await sql<{ by: string }>(
      "select absence_alerts_sent_by_user_id as by from attendance_sessions where id = $1",
      [id],
    );
    expect([teacherA.userId, owner.userId]).toContain(stamp!.by);

    // A transient failure retries without sending twice to the parent who already got it.
    mock.failNext("rate_limited", true);
    await run();
    await sql(
      "update notification_jobs set next_run_at = now() - interval '1 second' where status = 'queued'",
    );
    await run();
    expect(mock.sent).toHaveLength(2);
    expect(new Set(mock.sent.map((s) => s.to)).size).toBe(1); // both parents share the test number
  });

  it("the per-student button resends only after a failure", async () => {
    await settings("button");
    const id = await register({ s1: "absent" });
    await sendAbsenceAlerts(handle.db, teacherA, id);
    mock.failNext("invalid_recipient", false, 2);
    await run();
    let panel = await getAbsencePanel(handle.db, teacherA, id);
    expect(panel!.lines[kids.s1!.enrollmentId]!.map((l) => l.state)).toEqual([
      "failed",
      "failed",
    ]);
    const one = { enrollmentId: kids.s1!.enrollmentId };
    expect(await sendAbsenceAlerts(handle.db, teacherA, id, one)).toEqual({
      queued: 2,
      skipped: 0,
      already: 0,
    });
    await run();
    expect(mock.sent).toHaveLength(2);
    panel = await getAbsencePanel(handle.db, teacherA, id);
    expect(panel!.lines[kids.s1!.enrollmentId]!.map((l) => l.state)).toEqual([
      "sent",
      "sent",
    ]);
    // Now sent: pressing again does nothing.
    expect(
      (await sendAbsenceAlerts(handle.db, teacherA, id, one)).already,
    ).toBe(2);
    // A student who is not absent is refused.
    await expect(
      sendAbsenceAlerts(handle.db, teacherA, id, {
        enrollmentId: kids.s2!.enrollmentId,
      }),
    ).rejects.toMatchObject({ reason: "not_absent" });
  });

  it("a draft register cannot send", async () => {
    await settings("button");
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: { sectionId: ids.secA! },
      date: TODAY,
      label: `Draft ${++labels}`,
    });
    await expect(
      sendAbsenceAlerts(handle.db, teacherA, id),
    ).rejects.toBeInstanceOf(AbsenceAlertsRefusedError);
  });
});

describe("who may send (39)", () => {
  it("a teacher only for their own groups; no permission, no send; other institutes learn nothing", async () => {
    await settings("button");
    const id = await register({ s1: "absent" });
    await expect(
      sendAbsenceAlerts(handle.db, teacherB, id),
    ).rejects.toBeInstanceOf(AttendanceSessionNotFoundError);
    expect(await getAbsencePanel(handle.db, teacherB, id)).toBeNull();
    await expect(
      sendAbsenceAlerts(handle.db, accountant, id),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      sendAbsenceAlerts(handle.db, ownerBeta, id),
    ).rejects.toBeInstanceOf(AttendanceSessionNotFoundError);
    expect(await getAbsencePanel(handle.db, ownerBeta, id)).toBeNull();
    expect(await alerts(id)).toEqual([]);
    // The principal (all branches) may.
    expect((await sendAbsenceAlerts(handle.db, principal, id)).queued).toBe(2);
  });
});

describe("corrections (39)", () => {
  it("absent corrected to present: no absence message if not yet sent, and a correction to those told", async () => {
    await settings("button", true, true);
    const id = await register({ s1: "absent" });
    await sendAbsenceAlerts(handle.db, owner, id);
    await run();
    expect(mock.sent).toHaveLength(2);
    const [record] = await sql<{ id: string }>(
      "select id from attendance_records where session_id = $1 and enrollment_id = $2",
      [id, kids.s1!.enrollmentId],
    );
    const { correctionId } = await correctAttendanceMark(handle.db, owner, {
      recordId: record!.id,
      status: "present",
      reason: "Arrived late, marked absent by mistake",
    });
    const corrections = (await alerts(id)).filter(
      (r) => r.event === "absence_corrected",
    );
    expect(corrections).toHaveLength(2);
    expect(corrections[0]!.correctionId).toBe(correctionId);
    mock.reset();
    await run();
    expect(mock.sent.map((s) => s.template)).toEqual([
      "absence_corrected_alert",
      "absence_corrected_alert",
    ]);

    // Corrected before the job ran: the absence message is never sent.
    const id2 = await register({ s1: "absent" });
    await sendAbsenceAlerts(handle.db, owner, id2);
    const [record2] = await sql<{ id: string }>(
      "select id from attendance_records where session_id = $1 and enrollment_id = $2",
      [id2, kids.s1!.enrollmentId],
    );
    await settings("button", true, false);
    await correctAttendanceMark(handle.db, owner, {
      recordId: record2!.id,
      status: "present",
      reason: "Was in the library",
    });
    mock.reset();
    await run();
    expect(mock.sent).toHaveLength(0);
    const [job] = await sql<{ code: string }>(
      "select j.last_error_code as code from notification_jobs j join absence_alerts a on a.job_id = j.id where a.session_id = $1 limit 1",
      [id2],
    );
    expect(job!.code).toBe("no_longer_absent");
  });
});

describe("the database (39)", () => {
  it("lets a submitted register take the alert stamp once and nothing else; alerts keep their identity", async () => {
    await settings("button");
    const id = await register({ s1: "absent" });
    await expect(
      sql("update attendance_sessions set session_label = 'x' where id = $1", [
        id,
      ]),
    ).rejects.toMatchObject({
      constraint: "attendance_sessions_submitted_frozen",
    });
    await sendAbsenceAlerts(handle.db, owner, id);
    await expect(
      sql(
        "update attendance_sessions set absence_alerts_sent_by_user_id = $2 where id = $1",
        [id, teacherA.userId],
      ),
    ).rejects.toMatchObject({
      constraint: "attendance_sessions_submitted_frozen",
    });
    const [row] = await alerts(id);
    await expect(
      sql("update absence_alerts set guardian_id = $2 where id = $1", [
        row!.id,
        ids.g2,
      ]),
    ).rejects.toMatchObject({ constraint: "absence_alerts_identity_frozen" });
    await expect(
      sql("delete from absence_alerts where id = $1", [row!.id]),
    ).rejects.toMatchObject({ constraint: "attendance_never_deleted" });
    await expect(
      sql("update absence_alerts set job_id = null where id = $1", [row!.id]),
    ).rejects.toMatchObject({ constraint: "absence_alerts_values_valid" });
  });
});

describe("register statuses (39, unit)", () => {
  it("maps deliveries and skips to what the register shows", () => {
    const base = {
      status: "queued",
      skipReason: null,
      jobStatus: "queued",
      jobError: null,
      deliveryStatus: null,
      deliveryError: null,
    };
    expect(alertState(base).state).toBe("queued");
    expect(alertState({ ...base, deliveryStatus: "queued" }).state).toBe(
      "sent",
    );
    expect(alertState({ ...base, deliveryStatus: "read" }).state).toBe(
      "delivered",
    );
    expect(
      alertState({ ...base, jobStatus: "failed", jobError: "no_recipient" }),
    ).toEqual({ state: "failed", reason: "no_recipient" });
    expect(
      alertState({ ...base, status: "skipped", skipReason: "opted_out" }).state,
    ).toBe("opted_out");
  });
});
