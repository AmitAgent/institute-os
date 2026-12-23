import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
  getAttendanceSheet,
  openAttendanceSession,
  saveAttendanceDraft,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import { recordPayment } from "@/modules/finance";
import {
  createFeeHead,
  createFeeStructure,
} from "@/modules/finance/configuration";
import { generateFeeInvoice } from "@/modules/finance/invoices";
import {
  dailyCollections,
  outstandingByBranchProgram,
} from "@/modules/finance/reports";
import { reversePayment } from "@/modules/finance/reversals";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  attendanceMetrics,
  financeMetrics,
  freshness,
  parseDashboardFilter,
  studentMetrics,
  workMetrics,
  type DashboardFilter,
} from "@/modules/reporting";
import {
  changeFeeStructure,
  createTask,
  saveApprovalPolicy,
} from "@/modules/tasks-approvals";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { templateClause } from "./template-db";

/**
 * Phase 28 acceptance tests on a real, throwaway PostgreSQL database: the owner dashboard's student and attendance
 * metrics (28A) and its finance and approval metrics against the 18B reports (28B), on shared fixtures.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p28_${process.pid}_${Date.now()}`;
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
const ctx = {} as Record<string, AccessContext>;
let TODAY: string;
const enrolled: Record<string, string[]> = { north: [], south: [] };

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
async function enrol(pairId: string, sectionId: string) {
  const { id } = await createApplication(handle.db, ctx.owner!, {
    applicantName: `Phase28 Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Phase28 Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, ctx.owner!, id);
  await selectBranchProgram(handle.db, ctx.owner!, id, pairId);
  await submitApplication(handle.db, ctx.owner!, id);
  await approveApplication(handle.db, ctx.owner!, id);
  const { enrollmentId } = await activateApplication(handle.db, ctx.owner!, id);
  await placeEnrollmentInSection(handle.db, ctx.owner!, {
    enrollmentId,
    sectionId,
  });
  return enrollmentId;
}

/** Marks a section's roster with the given statuses in order, then submits (or keeps it a draft). */
async function attendance(
  teacher: AccessContext,
  sectionId: string,
  date: string,
  statuses: ("present" | "absent" | "late" | "leave")[],
  submit = true,
) {
  const { id } = await openAttendanceSession(handle.db, teacher, {
    group: { sectionId },
    date,
    label: "Day",
  });
  const sheet = await getAttendanceSheet(handle.db, teacher, id);
  const marks = sheet!.rows.map((r, i) => ({
    enrollmentId: r.enrollmentId,
    status: statuses[i] ?? "present",
  }));
  if (submit) await submitAttendanceSession(handle.db, teacher, id, marks);
  else await saveAttendanceDraft(handle.db, teacher, id, marks);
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
  const ownerId = await makeUser("owner-alpha@example.in");
  const betaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerId },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: betaId },
    script,
  );
  ctx.owner = await contextOf(ownerId, ids.alpha);
  ctx.betaOwner = await contextOf(betaId, ids.beta);
  TODAY = await institutionToday(handle.db, ids.alpha);

  const o = ctx.owner;
  ids.north = (
    await createBranch(handle.db, o, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(handle.db, o, { code: "south", name: "South" })
  ).id;
  ids.school = (
    await createProgram(handle.db, o, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pNorth = (
    await offerProgramAtBranch(handle.db, o, {
      branchId: ids.north,
      programId: ids.school,
    })
  ).id;
  ids.pSouth = (
    await offerProgramAtBranch(handle.db, o, {
      branchId: ids.south,
      programId: ids.school,
    })
  ).id;
  ids.year = (
    await createAcademicYear(handle.db, o, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  for (const [key, pair] of [
    ["North", ids.pNorth],
    ["South", ids.pSouth],
  ] as const) {
    const classId = (
      await createSchoolClass(handle.db, o, {
        branchProgramId: pair,
        name: "Class 5",
      })
    ).id;
    ids[`sec${key}`] = (
      await createSchoolSection(handle.db, o, {
        classId,
        academicYearId: ids.year,
        name: "A",
      })
    ).id;
  }

  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: principalId, branchIds: [ids.north] },
    script,
  );
  ctx.principalNorth = await contextOf(principalId, ids.alpha);
  ctx.accountant = await contextOf(
    await member(ids.alpha, "accounts@example.in", "accountant"),
    ids.alpha,
  );
  for (const [key, branchId, pair, section] of [
    ["North", ids.north, ids.pNorth, ids.secNorth],
    ["South", ids.south, ids.pSouth, ids.secSouth],
  ] as const) {
    const teacher = await contextOf(
      await member(
        ids.alpha,
        `teacher-${key.toLowerCase()}@example.in`,
        "teacher",
      ),
      ids.alpha,
    );
    const { id: staffId } = await createStaff(handle.db, o, {
      fullName: `Teacher ${key}`,
      homeBranchId: branchId,
      employmentStatus: "active",
    });
    await linkStaffAccount(handle.db, o, staffId, teacher.membershipId);
    await assignStaffToBranchProgram(handle.db, o, {
      staffId,
      branchProgramId: pair,
      startsOn: shiftDay(TODAY, -90),
    });
    await assignTeacher(handle.db, o, {
      staffId,
      kind: "class_teacher",
      sectionId: section,
      startsOn: shiftDay(TODAY, -60),
    });
    ctx[`teacher${key}`] = teacher;
  }

  // North: three enrolled, one later withdrawn. South: two.
  for (let i = 0; i < 3; i++)
    enrolled.north!.push(await enrol(ids.pNorth, ids.secNorth));
  for (let i = 0; i < 2; i++)
    enrolled.south!.push(await enrol(ids.pSouth, ids.secSouth));
  await setEnrollmentStatus(
    handle.db,
    o,
    enrolled.north![2]!,
    "withdrawn",
    "Family moved away",
  );

  // Attendance: North yesterday submitted (present, absent), North today a draft; South today submitted (present, late).
  await attendance(ctx.teacherNorth!, ids.secNorth, shiftDay(TODAY, -1), [
    "present",
    "absent",
  ]);
  await attendance(ctx.teacherNorth!, ids.secNorth, TODAY, ["present"], false);
  await attendance(ctx.teacherSouth!, ids.secSouth, TODAY, ["present", "late"]);
}, 240_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const week = (over: Partial<DashboardFilter> = {}): DashboardFilter => ({
  from: shiftDay(TODAY, -6),
  to: TODAY,
  branchId: null,
  programId: null,
  ...over,
});

describe("student and attendance metrics (28A)", () => {
  it("numbers match the fixtures for the owner", async () => {
    expect(await studentMetrics(handle.db, ctx.owner!, week())).toEqual({
      activeStudents: 4,
      activeEnrollments: 4,
      newEnrollments: 5,
      leftEnrollments: 1,
    });
    const a = await attendanceMetrics(handle.db, ctx.owner!, week());
    expect(a).toEqual({
      sessions: 2,
      draftSessions: 1,
      marks: { present: 2, absent: 1, late: 1, leave: 0 },
      totalMarks: 4,
      attendedPercent: 75,
    });
    expect(freshness(week(), TODAY)).toBe("live");
  });

  it("a branch-limited person sees only their branch, and cannot ask for another", async () => {
    const p = ctx.principalNorth!;
    expect(await studentMetrics(handle.db, p, week())).toEqual({
      activeStudents: 2,
      activeEnrollments: 2,
      newEnrollments: 3,
      leftEnrollments: 1,
    });
    expect(await attendanceMetrics(handle.db, p, week())).toMatchObject({
      sessions: 1,
      draftSessions: 1,
      marks: { present: 1, absent: 1, late: 0, leave: 0 },
      attendedPercent: 50,
    });
    expect(() => parseDashboardFilter(p, { branch: ids.south }, TODAY)).toThrow(
      expect.objectContaining({ name: "AccessDeniedError" }),
    );
    // Even a filter that slips past the parser cannot widen the scope.
    expect(
      (await studentMetrics(handle.db, p, week({ branchId: ids.south })))
        .activeStudents,
    ).toBe(0);
  });

  it("branch and program filters narrow; an empty or past period shows zero, not an error", async () => {
    const south = week({ branchId: ids.south });
    expect(
      (await studentMetrics(handle.db, ctx.owner!, south)).activeStudents,
    ).toBe(2);
    expect(await attendanceMetrics(handle.db, ctx.owner!, south)).toMatchObject(
      {
        sessions: 1,
        marks: { present: 1, late: 1, absent: 0, leave: 0 },
      },
    );
    expect(
      (
        await studentMetrics(
          handle.db,
          ctx.owner!,
          week({ programId: ids.school }),
        )
      ).activeStudents,
    ).toBe(4);
    expect(
      await attendanceMetrics(
        handle.db,
        ctx.owner!,
        week({ programId: ids.school }),
      ),
    ).toMatchObject({ sessions: 2, totalMarks: 4 });
    expect(
      (
        await attendanceMetrics(
          handle.db,
          ctx.owner!,
          week({ programId: ids.alpha }),
        )
      ).sessions,
    ).toBe(0);
    const nowhere = week({ programId: ids.alpha });
    expect(
      (await studentMetrics(handle.db, ctx.owner!, nowhere)).activeStudents,
    ).toBe(0);
    const past = week({ from: shiftDay(TODAY, -60), to: shiftDay(TODAY, -40) });
    expect(freshness(past, TODAY)).toBe("historical");
    expect(await attendanceMetrics(handle.db, ctx.owner!, past)).toMatchObject({
      sessions: 0,
      totalMarks: 0,
      attendedPercent: null,
    });
    expect(
      (await studentMetrics(handle.db, ctx.owner!, past)).newEnrollments,
    ).toBe(0);
    // Yesterday alone: the date boundary is the institute's day.
    expect(
      (
        await attendanceMetrics(
          handle.db,
          ctx.owner!,
          week({ from: shiftDay(TODAY, -1), to: shiftDay(TODAY, -1) }),
        )
      ).sessions,
    ).toBe(1);
  });

  it("each metric asks for its module's permission; other institutes see nothing", async () => {
    await expect(
      attendanceMetrics(handle.db, ctx.accountant!, week()),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      attendanceMetrics(handle.db, ctx.teacherNorth!, week()),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    expect(
      (await studentMetrics(handle.db, ctx.betaOwner!, week())).activeStudents,
    ).toBe(0);
  });

  it("refuses malformed, reversed and over-long ranges", () => {
    const o = ctx.owner!;
    expect(() =>
      parseDashboardFilter(o, { from: "2026-02-30" }, TODAY),
    ).toThrow(/real days/);
    expect(() =>
      parseDashboardFilter(o, { from: TODAY, to: shiftDay(TODAY, -1) }, TODAY),
    ).toThrow(/after/);
    expect(() =>
      parseDashboardFilter(
        o,
        { from: shiftDay(TODAY, -100), to: TODAY },
        TODAY,
      ),
    ).toThrow(/at most/);
    expect(parseDashboardFilter(o, {}, TODAY)).toEqual({
      from: `${TODAY.slice(0, 7)}-01`,
      to: TODAY,
      branchId: null,
      programId: null,
    });
  });
});

// ---------------------------------------------------------------- 28B

describe("finance, approvals and tasks against the reports (28B)", () => {
  const accounts: Record<string, string[]> = { north: [], south: [] };
  const structure: Record<string, string> = {};
  const rupees = (n: number) => n * 100;

  beforeAll(async () => {
    const o = ctx.owner!;
    for (const [key, pair] of [
      ["north", ids.pNorth!],
      ["south", ids.pSouth!],
    ] as const) {
      const { id: head } = await createFeeHead(handle.db, o, {
        name: `Tuition ${key}`,
      });
      structure[key] = (
        await createFeeStructure(handle.db, o, {
          feeHeadId: head,
          branchProgramId: pair,
          name: `Monthly ${key}`,
          amount: "1000",
          scheduleKind: "recurring",
          intervalMonths: 1,
          dueDay: 5,
        })
      ).id;
      for (const enrollmentId of enrolled[key]!) {
        const [row] = await sql<{ id: string; status: string }>(
          "select a.id, e.status from fee_accounts a join student_enrollments e on e.id = a.enrollment_id where a.enrollment_id = $1",
          [enrollmentId],
        );
        if (row?.status !== "active") continue;
        accounts[key]!.push(row.id);
        await generateFeeInvoice(handle.db, o, { feeAccountId: row.id });
      }
    }
    const pay = async (feeAccountId: string, amount: string, method = "cash") =>
      (
        await recordPayment(handle.db, o, {
          feeAccountId,
          idempotencyKey: randomUUID(),
          amount,
          method: method as "cash",
          ...(method === "upi" ? { reference: "UPI-TEST-0001" } : {}),
        })
      ).paymentId;
    await pay(accounts.north![0]!, "600");
    await pay(accounts.south![0]!, "1000", "upi");
    const wrong = await pay(accounts.north![1]!, "300");
    await reversePayment(handle.db, o, {
      paymentId: wrong,
      reason: "Entered against the wrong student",
    });
  });

  const reports = async (context: AccessContext) => ({
    daily: await dailyCollections(handle.db, context, {
      from: week().from,
      to: week().to,
    }),
    outstanding: await outstandingByBranchProgram(handle.db, context),
  });

  it("dashboard totals equal the finance reports, and match the fixtures", async () => {
    const dash = await financeMetrics(handle.db, ctx.owner!, week());
    const { daily, outstanding } = await reports(ctx.owner!);
    expect(dash.collected).toEqual(daily.total);
    expect(dash.reversed).toEqual(daily.reversed);
    expect(dash.outstanding).toEqual({
      asOf: outstanding.asOf,
      outstandingPaise: outstanding.total.outstandingPaise,
      overduePaise: outstanding.total.overduePaise,
      openInvoices: outstanding.total.openInvoices,
    });
    expect(dash.collected).toEqual({ count: 2, totalPaise: rupees(1600) });
    expect(dash.reversed).toEqual({ count: 1, totalPaise: rupees(300) });
    expect(outstanding.total.billedPaise).toBe(rupees(4000));
    expect(dash.outstanding.outstandingPaise).toBe(
      outstanding.total.billedPaise - outstanding.total.paidPaise,
    );
  });

  it("the branch filter equals the report's rows for that branch, and a limited person sees only theirs", async () => {
    const { outstanding } = await reports(ctx.owner!);
    const north = outstanding.rows.filter((r) => r.branchId === ids.north);
    const owed = north.reduce((sum, r) => sum + r.outstandingPaise, 0);
    const dashNorth = await financeMetrics(
      handle.db,
      ctx.owner!,
      week({ branchId: ids.north }),
    );
    expect(dashNorth.outstanding.outstandingPaise).toBe(owed);
    expect(dashNorth.collected).toEqual({ count: 1, totalPaise: rupees(600) });
    expect(dashNorth.reversed.totalPaise).toBe(rupees(300));

    const principal = await financeMetrics(
      handle.db,
      ctx.principalNorth!,
      week(),
    );
    expect(principal).toEqual(dashNorth);
    const principalReports = await reports(ctx.principalNorth!);
    expect(principal.collected).toEqual(principalReports.daily.total);
    expect(principal.outstanding.outstandingPaise).toBe(
      principalReports.outstanding.total.outstandingPaise,
    );
  });

  it("program filter, empty periods and permissions", async () => {
    expect(
      (
        await financeMetrics(
          handle.db,
          ctx.owner!,
          week({ programId: ids.school }),
        )
      ).collected.totalPaise,
    ).toBe(rupees(1600));
    const none = await financeMetrics(
      handle.db,
      ctx.owner!,
      week({ programId: ids.alpha }),
    );
    expect(none.collected).toEqual({ count: 0, totalPaise: 0 });
    expect(none.outstanding.outstandingPaise).toBe(0);
    const past = await financeMetrics(
      handle.db,
      ctx.owner!,
      week({ from: shiftDay(TODAY, -60), to: shiftDay(TODAY, -40) }),
    );
    expect(past.collected).toEqual({ count: 0, totalPaise: 0 });
    await expect(
      financeMetrics(handle.db, ctx.teacherNorth!, week()),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    expect(
      (await financeMetrics(handle.db, ctx.accountant!, week())).collected,
    ).toEqual({ count: 2, totalPaise: rupees(1600) });
    expect(
      (await financeMetrics(handle.db, ctx.betaOwner!, week())).collected,
    ).toEqual({ count: 0, totalPaise: 0 });
  });

  it("pending approvals and open tasks are counted for those who handle them, in their branches", async () => {
    await saveApprovalPolicy(handle.db, ctx.owner!, {
      action: "fee_structure.update",
      active: true,
      allowSelfApproval: false,
    });
    await changeFeeStructure(handle.db, ctx.accountant!, structure.north!, {
      name: "Monthly north",
      amount: "1100",
      scheduleKind: "recurring",
      intervalMonths: 1,
      dueDay: 5,
    });
    const task = (branchId: string, dueOn: string) =>
      createTask(handle.db, ctx.owner!, {
        title: "Follow up on unpaid fees",
        description: "",
        assigneeMembershipId: ctx.accountant!.membershipId,
        branchId,
        dueOn,
        priority: "normal",
        requiresReview: false,
        resourceType: "",
        resourceId: "",
      });
    await task(ids.north!, shiftDay(TODAY, -1));
    await task(ids.south!, shiftDay(TODAY, 7));

    expect(
      await workMetrics(handle.db, ctx.owner!, { branchId: null }, TODAY),
    ).toEqual({
      pendingApprovals: 1,
      openTasks: 2,
      overdueTasks: 1,
    });
    expect(
      await workMetrics(handle.db, ctx.owner!, { branchId: ids.south! }, TODAY),
    ).toEqual({ pendingApprovals: 0, openTasks: 1, overdueTasks: 0 });
    // The principal manages tasks in North only and is not an approver.
    expect(
      await workMetrics(
        handle.db,
        ctx.principalNorth!,
        { branchId: null },
        TODAY,
      ),
    ).toEqual({ pendingApprovals: null, openTasks: 1, overdueTasks: 1 });
    expect(
      await workMetrics(
        handle.db,
        ctx.teacherNorth!,
        { branchId: null },
        TODAY,
      ),
    ).toEqual({ pendingApprovals: null, openTasks: null, overdueTasks: null });
  });
});
