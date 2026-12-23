import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  createSubject,
} from "@/modules/academics-school";
import { shiftDay } from "@/modules/attendance";
import {
  addDemoGradeScale,
  addPaper,
  createExamination,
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
  admissionsFunnel,
  admissionsToday,
  attendanceByDay,
  exportOwnerReport,
  missingMarks,
  missingRegisters,
  ownerReport,
  ownerReportRows,
  parseOwnerReportFilter,
  staffToday,
} from "@/modules/reporting";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createLeaveType,
  createStaff,
  institutionToday,
  linkStaffAccount,
  requestLeave,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 45 acceptance tests (ADR-0054) on a real, throwaway PostgreSQL database: registers not submitted today with
 * their teacher, marks not entered by teacher, teacher attendance and leave, the admissions funnel, the owner report
 * and its audited export; permissions per card, branch scope, tenant isolation and wrong roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p45_${process.pid}_${Date.now()}`;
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
let accountant: AccessContext;
let coordinatorSouth: AccessContext;
let teacherA: AccessContext;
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
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function member(
  tenantId: string,
  email: string,
  roleKey: string,
  branchIds?: string[],
) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  if (branchIds)
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId, userId, branchIds },
      script,
    );
  return contextOf(userId, tenantId);
}
const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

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
  ids.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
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
  accountant = await member(ids.alpha, "accounts@example.in", "accountant");
  coordinatorSouth = await member(
    ids.alpha,
    "coord-south@example.in",
    "branch_coordinator",
    [ids.south],
  );
  teacherA = await member(ids.alpha, "teacher-a@example.in", "teacher");
  const { id: staffA } = await createStaff(handle.db, owner, {
    fullName: "Teacher Asha",
    homeBranchId: ids.north,
    employmentStatus: "active",
  });
  ids.staffA = staffA;
  await linkStaffAccount(handle.db, owner, staffA, teacherA.membershipId);
  await assignStaffToBranchProgram(handle.db, owner, {
    staffId: staffA,
    branchProgramId: ids.pSchool,
    startsOn: shiftDay(TODAY, -90),
  });
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "class_teacher",
    sectionId: ids.secA,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "subject_teacher",
    sectionId: ids.secA,
    subjectId: ids.maths,
    startsOn: shiftDay(TODAY, -60),
  });
  // Both sections have a maths period today.
  for (const [section, startsAt, endsAt] of [
    [ids.secA, "09:00", "09:40"],
    [ids.secB, "10:00", "10:40"],
  ])
    await sql(
      "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, staff_id, weekday, starts_at, ends_at, created_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, $9, $10, $8)",
      [
        ids.alpha,
        ids.pSchool,
        ids.north,
        section,
        ids.maths,
        staffA,
        isoWeekday(TODAY),
        owner.userId,
        startsAt,
        endsAt,
      ],
    );
  await sql(
    "update timetable_slots set status = 'published', published_by_user_id = $1, published_at = now() where tenant_id = $2",
    [owner.userId, ids.alpha],
  );
  // 5B has started its register today; 5A has not.
  await sql(
    "insert into attendance_sessions (tenant_id, branch_program_id, branch_id, section_id, session_date, session_label, created_by_user_id) values ($1, $2, $3, $4, $5, 'Day', $6)",
    [ids.alpha, ids.pSchool, ids.north, ids.secB, TODAY, owner.userId],
  );
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const all = { branchId: null, programId: null };

describe("Phase 45: Command Centre", () => {
  it("lists registers not submitted today with their teacher, and drops one once submitted", async () => {
    const rows = await missingRegisters(handle.db, owner, TODAY, all);
    const byGroup = Object.fromEntries(rows!.map((r) => [r.groupName, r]));
    expect(byGroup["Class 5 A"]).toMatchObject({
      teacherName: "Teacher Asha",
      state: "none",
      branchName: "North",
    });
    expect(byGroup["Class 5 B"]).toMatchObject({ state: "draft" });

    await sql(
      "update attendance_sessions set status = 'submitted', submitted_by_user_id = $1, submitted_at = now() where section_id = $2",
      [owner.userId, ids.secB],
    );
    const after = await missingRegisters(handle.db, owner, TODAY, all);
    expect(after!.map((r) => r.groupName)).toEqual(["Class 5 A"]);
    expect(
      (await attendanceByDay(
        handle.db,
        owner,
        { from: TODAY, to: TODAY },
        all,
      ))![0],
    ).toMatchObject({ day: TODAY, marks: 0, percent: null });

    // Branch scope, permissions and other institutes.
    expect(
      await missingRegisters(handle.db, coordinatorSouth, TODAY, all),
    ).toEqual([]);
    expect(
      await missingRegisters(handle.db, accountant, TODAY, all),
    ).toBeNull();
    expect(await missingRegisters(handle.db, ownerBeta, TODAY, all)).toEqual(
      [],
    );
  });

  it("lists papers held whose marks are not entered, by subject teacher", async () => {
    ids.scale = (await addDemoGradeScale(handle.db, owner)).id;
    const { id: examId } = await createExamination(handle.db, owner, {
      kind: "school",
      category: "unit_test",
      name: "Unit test 1",
      classId: ids.class5!,
      academicYearId: ids.year!,
      gradeScaleId: ids.scale,
    });
    await addPaper(handle.db, owner, examId, {
      subjectId: ids.maths!,
      maxMarks: "50",
      passMarks: "",
      heldOn: shiftDay(TODAY, -2),
    });
    const rows = await missingMarks(handle.db, owner, TODAY, all);
    expect(
      rows!.map((r) => [r.groupName, r.teacherName, r.state]).sort(),
    ).toEqual([
      ["Class 5 A", "Teacher Asha", "none"],
      ["Class 5 B", null, "none"],
    ]);
    expect(await missingMarks(handle.db, accountant, TODAY, all)).toBeNull();
    expect(await missingMarks(handle.db, ownerBeta, TODAY, all)).toEqual([]);
  });

  it("counts teachers today and pending leave; admissions today and the funnel", async () => {
    const { id: typeId } = await createLeaveType(handle.db, owner, {
      name: "Casual",
      yearlyAllowanceDays: "",
    });
    await requestLeave(handle.db, teacherA, {
      staffId: ids.staffA!,
      typeId,
      startsOn: shiftDay(TODAY, 5),
      endsOn: shiftDay(TODAY, 5),
      halfDay: false,
      reason: "Family function",
    });
    const staff = await staffToday(handle.db, owner, TODAY);
    expect(staff!.marks).toMatchObject({ unmarked: 1, present: 0 });
    expect(staff!.pendingLeave).toBe(1);
    expect(staff!.uncovered).toEqual([]);
    expect(await staffToday(handle.db, accountant, TODAY)).toBeNull();

    await sql(
      `insert into admission_enquiries (tenant_id, branch_id, child_name, guardian_name, phone, consent_notice_text)
       values ($1, $2, 'Child', 'Guardian', '90000 00000', 'Consent'), ($1, $2, 'Child Two', 'Guardian', '90000 00000', 'Consent')`,
      [ids.alpha, ids.north],
    );
    expect(await admissionsToday(handle.db, owner, TODAY, all)).toMatchObject({
      newToday: 2,
      newThisWeek: 2,
    });
    expect(
      await admissionsFunnel(
        handle.db,
        owner,
        { from: shiftDay(TODAY, -29), to: TODAY },
        all,
      ),
    ).toEqual({ enquiries: 2, applications: 0, approved: 0, enrolled: 0 });
    expect(
      (await admissionsToday(handle.db, coordinatorSouth, TODAY, all))!
        .newToday,
    ).toBe(0);
    expect(
      await admissionsFunnel(
        handle.db,
        ownerBeta,
        { from: shiftDay(TODAY, -29), to: TODAY },
        all,
      ),
    ).toMatchObject({ enquiries: 0 });
  });
});

describe("Phase 45: owner reports", () => {
  it("builds a daily report per permission; export needs its own permission and is audited", async () => {
    const filter = parseOwnerReportFilter(owner, { period: "day" }, TODAY);
    const report = await ownerReport(handle.db, owner, filter);
    expect(report.attendance!.missing!.map((m) => m.groupName)).toEqual([
      "Class 5 A",
    ]);
    expect(report.staff!.pendingLeave).toBe(1);
    expect(report.collections!.totalPaise).toBe(0);
    expect(report.admissions!.enquiries).toBe(2);
    expect(report.results!.draft).toBe(0);
    const rows = ownerReportRows(report);
    expect(rows[0]).toEqual(["section", "measure", "value"]);

    // The principal may view but not export; the accountant may not open reports at all.
    const principalFilter = parseOwnerReportFilter(principal, {}, TODAY);
    await ownerReport(handle.db, principal, principalFilter);
    await expect(
      exportOwnerReport(handle.db, principal, principalFilter),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(() => parseOwnerReportFilter(accountant, {}, TODAY)).toThrow(
      AccessDeniedError,
    );

    await exportOwnerReport(handle.db, owner, filter);
    const [audit] = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where tenant_id = $1 and action = 'report.exported'",
      [ids.alpha],
    );
    expect(audit!.new_values).toMatchObject({ period: "day", from: TODAY });
    expect(JSON.stringify(audit!.new_values)).not.toMatch(/Asha|Class 5/);
  });

  it("refuses future dates, bad months, and branches outside scope; another institute sees none of it", async () => {
    expect(() =>
      parseOwnerReportFilter(owner, { day: shiftDay(TODAY, 3) }, TODAY),
    ).toThrow(/future/);
    expect(() =>
      parseOwnerReportFilter(
        owner,
        { period: "month", month: "2026-13" },
        TODAY,
      ),
    ).toThrow();
    const monthly = parseOwnerReportFilter(
      owner,
      { period: "month", month: TODAY.slice(0, 7) },
      TODAY,
    );
    expect(monthly.from).toBe(`${TODAY.slice(0, 7)}-01`);
    expect(monthly.to).toBe(TODAY);

    expect(() =>
      parseOwnerReportFilter(coordinatorSouth, { branch: ids.north }, TODAY),
    ).toThrow(AccessDeniedError);
    const beta = await ownerReport(
      handle.db,
      ownerBeta,
      parseOwnerReportFilter(ownerBeta, {}, TODAY),
    );
    expect(beta.attendance!.missing).toEqual([]);
    expect(beta.staff!.pendingLeave).toBe(0);
    expect(beta.admissions!.enquiries).toBe(0);
  });
});
