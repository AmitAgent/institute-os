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
import { contextWhenBlocked } from "@/modules/maintenance/gate";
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
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  assignStaffToBranchProgram,
  assignSubstitute,
  assignTeacher,
  cancelLeave,
  canTeachGroup,
  createLeaveType,
  createStaff,
  decideLeave,
  institutionToday,
  leaveBalances,
  leaveCover,
  LeaveError,
  linkStaffAccount,
  listLeave,
  markStaffAttendance,
  requestLeave,
  staffAttendanceRegister,
  substituteChoices,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 44 acceptance tests (ADR-0052) on a real, throwaway PostgreSQL database: leave requests, overlaps and
 * allowance, decisions by someone else, cover lists from the published timetable, substitutes limited to the covered
 * group and dates, rejected or cancelled leave granting nothing, staff attendance; tenant isolation and wrong roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p44_${process.pid}_${Date.now()}`;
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
let teacherA: AccessContext; // maths in 5A, class teacher of 5A
let teacherB: AccessContext; // maths in 5B, the substitute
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
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return contextOf(userId, tenantId);
}
async function teacher(email: string) {
  const context = await member(ids.alpha!, email, "teacher");
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName: `Teacher ${email.split("@")[0]}`,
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
  const a = await teacher("teacher-a@example.in");
  const b = await teacher("teacher-b@example.in");
  teacherA = a.context;
  teacherB = b.context;
  ids.staffA = a.staffId;
  ids.staffB = b.staffId;
  await assignTeacher(handle.db, owner, {
    staffId: a.staffId,
    kind: "subject_teacher",
    sectionId: ids.secA,
    subjectId: ids.maths,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: a.staffId,
    kind: "class_teacher",
    sectionId: ids.secA,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: b.staffId,
    kind: "subject_teacher",
    sectionId: ids.secB,
    subjectId: ids.maths,
    startsOn: shiftDay(TODAY, -60),
  });
  // Teacher A takes maths in 5A on the weekday of tomorrow, published.
  await sql(
    "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, staff_id, weekday, starts_at, ends_at, created_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, '09:00', '09:40', $8)",
    [
      ids.alpha,
      ids.pSchool,
      ids.north,
      ids.secA,
      ids.maths,
      a.staffId,
      isoWeekday(shiftDay(TODAY, 1)),
      owner.userId,
    ],
  );
  await sql(
    "update timetable_slots set status = 'published', published_by_user_id = $1, published_at = now() where tenant_id = $2",
    [owner.userId, ids.alpha],
  );
  ids.casual = (
    await createLeaveType(handle.db, owner, {
      name: "Casual",
      yearlyAllowanceDays: "3",
    })
  ).id;
  ids.duty = (
    await createLeaveType(handle.db, owner, {
      name: "On duty",
      yearlyAllowanceDays: "",
    })
  ).id;
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("leave", () => {
  it("refuses overlaps, counts the allowance, and is decided by someone else", async () => {
    const d = shiftDay(TODAY, 30);
    const { id } = await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: d,
      endsOn: shiftDay(d, 1),
      reason: "Board exam duty",
    });
    await expect(
      requestLeave(handle.db, teacherA, {
        typeId: ids.duty!,
        startsOn: shiftDay(d, 1),
        reason: "Another thing",
      }),
    ).rejects.toMatchObject({ reason: "overlap" });
    // Teacher A cannot decide their own; a teacher has no leave.decide at all.
    await expect(
      decideLeave(handle.db, teacherA, { leaveId: id, decision: "approve" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      decideLeave(handle.db, ownerBeta, { leaveId: id, decision: "approve" }),
    ).rejects.toBeInstanceOf(LeaveError);
    await decideLeave(handle.db, principal, {
      leaveId: id,
      decision: "reject",
      note: "Exams that week",
    });
    // Rejected leave no longer blocks the dates.
    await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: shiftDay(d, 1),
      reason: "Another thing",
    });
    // Allowance: 3 days of casual leave a year.
    // Every casual day below (up to casualDay + 6) must fall in one leave year, or the allowance resets between them.
    // Balances are for the current year, so use this year when a week still fits; else (Dec 26–31) next January.
    const daysTo = (day: string) =>
      Math.round(
        (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${TODAY}T00:00:00Z`)) /
          86_400_000,
      );
    const roomThisYear = daysTo(`${TODAY.slice(0, 4)}-12-31`) - 6;
    const thisYear = roomThisYear >= 1;
    const casualDay = thisYear
      ? Math.min(60, roomThisYear)
      : daysTo(`${Number(TODAY.slice(0, 4)) + 1}-01-10`);
    await requestLeave(handle.db, teacherB, {
      typeId: ids.casual!,
      startsOn: shiftDay(TODAY, casualDay),
      endsOn: shiftDay(TODAY, casualDay + 1),
      reason: "Family function",
    });
    await expect(
      requestLeave(handle.db, teacherB, {
        typeId: ids.casual!,
        startsOn: shiftDay(TODAY, casualDay + 5),
        endsOn: shiftDay(TODAY, casualDay + 6),
        reason: "Family function",
      }),
    ).rejects.toMatchObject({ reason: "balance" });
    const half = await requestLeave(handle.db, teacherB, {
      typeId: ids.casual!,
      startsOn: shiftDay(TODAY, casualDay + 5),
      halfDay: true,
      reason: "Doctor visit",
    });
    expect(half.id).toBeTruthy();
    const balance = await leaveBalances(handle.db, teacherB);
    if (thisYear)
      expect(balance.find((b) => b.typeId === ids.casual)).toMatchObject({
        allowanceHalves: 6,
        usedHalves: 5,
      });
    const audit = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "leave.requested",
      "leave.rejected",
    ]);
    expect(await listLeave(handle.db, ownerBeta)).toEqual([]);
  });

  it("the database refuses overlaps, changes and deletes", async () => {
    const d = shiftDay(TODAY, 90);
    const { id } = await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: d,
      reason: "Training",
    });
    await expect(
      sql(
        "insert into leave_requests (tenant_id, staff_id, branch_id, type_id, starts_on, ends_on, halves, reason, requested_by_user_id) values ($1, $2, $3, $4, $5, $5, 2, 'Again', $6)",
        [ids.alpha, ids.staffA, ids.north, ids.duty, d, owner.userId],
      ),
    ).rejects.toThrow(/overlaps/);
    await expect(
      sql("update leave_requests set ends_on = starts_on + 3 where id = $1", [
        id,
      ]),
    ).rejects.toThrow();
    await expect(
      sql("delete from leave_requests where id = $1", [id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql(
        "update leave_requests set status = 'approved', decided_by_user_id = requested_by_user_id, decided_at = now() where id = $1",
        [id],
      ),
    ).rejects.toThrow(/not_self/);
  });
});

describe("substitutes", () => {
  it("lists the cover, and a substitute teaches only the covered group on the covered days", async () => {
    const tomorrow = shiftDay(TODAY, 1);
    const { id } = await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: tomorrow,
      endsOn: shiftDay(tomorrow, 1),
      reason: "Workshop",
    });
    expect(await leaveCover(handle.db, principal, id)).toBeNull(); // not approved yet
    await decideLeave(handle.db, principal, {
      leaveId: id,
      decision: "approve",
    });
    const cover = (await leaveCover(handle.db, principal, id))!;
    const maths = cover.groups.find((g) => g.subjectId === ids.maths)!;
    expect(maths.slots).toEqual([
      { day: tomorrow, startsAt: "09:00:00", endsAt: "09:40:00" },
    ]);
    const register = cover.groups.find((g) => g.register)!;
    expect(register.sectionId).toBe(ids.secA);
    const choices = await substituteChoices(
      handle.db,
      principal,
      cover.leave,
      maths.branchProgramId,
    );
    expect(choices.map((c) => c.id)).toEqual([ids.staffB]);
    // Before: B does not teach 5A.
    expect(
      await canTeachGroup(
        handle.db,
        teacherB,
        { sectionId: ids.secA! },
        tomorrow,
      ),
    ).toBe(false);
    const sub = await assignSubstitute(handle.db, principal, {
      leaveId: id,
      groupKey: maths.key,
      substituteStaffId: ids.staffB!,
      startsOn: tomorrow,
      endsOn: tomorrow,
    });
    expect(sub.status).toBe("created");
    expect(
      (
        await assignSubstitute(handle.db, principal, {
          leaveId: id,
          groupKey: maths.key,
          substituteStaffId: ids.staffB!,
          startsOn: tomorrow,
          endsOn: tomorrow,
        })
      ).status,
    ).toBe("existing");
    // Covered group, covered day: yes. Other day, other group, a subject question (marks): no.
    expect(
      await canTeachGroup(
        handle.db,
        teacherB,
        { sectionId: ids.secA! },
        tomorrow,
      ),
    ).toBe(true);
    expect(
      await canTeachGroup(
        handle.db,
        teacherB,
        { sectionId: ids.secA! },
        shiftDay(tomorrow, 1),
      ),
    ).toBe(false);
    expect(
      await canTeachGroup(
        handle.db,
        teacherB,
        { sectionId: ids.secA!, subjectId: ids.maths! },
        tomorrow,
      ),
    ).toBe(false);
    // The substitute got a task.
    const [task] = await sql<{ title: string }>(
      "select title from tasks where assignee_membership_id = $1",
      [teacherB.membershipId],
    );
    expect(task!.title).toMatch(/^Cover Class 5 A Mathematics/);
    // Cancelling the leave stops the substitute at once.
    await cancelLeave(handle.db, teacherA, id);
    expect(
      await canTeachGroup(
        handle.db,
        teacherB,
        { sectionId: ids.secA! },
        tomorrow,
      ),
    ).toBe(false);
  });

  it("goes on while the institute is blocked, and the substitute is told by whoever assigns them (Phase 113)", async () => {
    const coordinator = await member(
      ids.alpha!,
      "coordinator-cover@example.in",
      "branch_coordinator",
    );
    // Neither has `tasks.manage`: the block takes it from the principal, and a coordinator never had it.
    for (const [i, who] of [
      contextWhenBlocked(principal),
      contextWhenBlocked(coordinator),
    ].entries()) {
      expect(who.permissions.has("tasks.manage")).toBe(false);
      expect(who.permissions.has("fees.read")).toBe(false);
      const day = shiftDay(TODAY, 1 + 7 * (i + 1));
      const { id } = await requestLeave(
        handle.db,
        contextWhenBlocked(teacherA),
        { typeId: ids.duty!, startsOn: day, reason: "Unwell" },
      );
      await decideLeave(handle.db, who, { leaveId: id, decision: "approve" });
      const cover = (await leaveCover(handle.db, who, id))!;
      const group = cover.groups.find((g) => g.subjectId === ids.maths)!;
      expect(
        (
          await substituteChoices(
            handle.db,
            who,
            cover.leave,
            group.branchProgramId,
          )
        ).map((c) => c.id),
      ).toEqual([ids.staffB]);
      await assignSubstitute(handle.db, who, {
        leaveId: id,
        groupKey: group.key,
        substituteStaffId: ids.staffB!,
      });
      expect(
        await canTeachGroup(
          handle.db,
          contextWhenBlocked(teacherB),
          { sectionId: ids.secA! },
          day,
        ),
      ).toBe(true);
      expect(
        await sql(
          "select title, created_by_user_id from tasks where assignee_membership_id = $1 and due_on = $2",
          [teacherB.membershipId, day],
        ),
      ).toEqual([
        {
          title: `Cover Class 5 A Mathematics, ${day} to ${day}`,
          created_by_user_id: who.userId,
        },
      ]);
      await markStaffAttendance(handle.db, who, {
        staffId: ids.staffB!,
        day: shiftDay(TODAY, -30 - i),
        status: "present",
      });
      await cancelLeave(handle.db, who, id);
    }
  });

  it("rejected leave grants nothing; substitutes outside the leave or for one's own leave are refused", async () => {
    const d = shiftDay(TODAY, 120);
    const { id } = await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: d,
      reason: "Seminar",
    });
    await expect(
      assignSubstitute(handle.db, principal, {
        leaveId: id,
        groupKey: "x",
        substituteStaffId: ids.staffB!,
      }),
    ).rejects.toMatchObject({ reason: "state" });
    await expect(
      sql(
        "insert into teacher_assignments (tenant_id, staff_id, kind, branch_program_id, branch_id, section_id, starts_on, ends_on, leave_request_id, created_by_user_id) values ($1, $2, 'substitute', $3, $4, $5, $6, $6, $7, $8)",
        [
          ids.alpha,
          ids.staffB,
          ids.pSchool,
          ids.north,
          ids.secA,
          d,
          id,
          owner.userId,
        ],
      ),
    ).rejects.toThrow(/approved leave/);
    await decideLeave(handle.db, principal, {
      leaveId: id,
      decision: "approve",
    });
    await expect(
      sql(
        "insert into teacher_assignments (tenant_id, staff_id, kind, branch_program_id, branch_id, section_id, starts_on, ends_on, leave_request_id, created_by_user_id) values ($1, $2, 'substitute', $3, $4, $5, $6, $6, $7, $8)",
        [
          ids.alpha,
          ids.staffB,
          ids.pSchool,
          ids.north,
          ids.secA,
          shiftDay(d, 1),
          id,
          owner.userId,
        ],
      ),
    ).rejects.toThrow(/within its dates/);
    await expect(
      sql(
        "insert into teacher_assignments (tenant_id, staff_id, kind, branch_program_id, branch_id, section_id, starts_on, ends_on, leave_request_id, created_by_user_id) values ($1, $2, 'substitute', $3, $4, $5, $6, $6, $7, $8)",
        [
          ids.alpha,
          ids.staffA,
          ids.pSchool,
          ids.north,
          ids.secA,
          d,
          id,
          owner.userId,
        ],
      ),
    ).rejects.toThrow(/someone else/);
    const cover = (await leaveCover(handle.db, principal, id))!;
    await expect(
      assignSubstitute(handle.db, accountant, {
        leaveId: id,
        groupKey: cover.groups[0]!.key,
        substituteStaffId: ids.staffB!,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("staff attendance", () => {
  it("self-marks today only, coordinators mark anyone, and approved leave shows when unmarked", async () => {
    await markStaffAttendance(handle.db, teacherB, {
      day: TODAY,
      status: "present",
    });
    await expect(
      markStaffAttendance(handle.db, teacherB, {
        day: shiftDay(TODAY, -1),
        status: "present",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      markStaffAttendance(handle.db, teacherB, {
        staffId: ids.staffA!,
        day: TODAY,
        status: "absent",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      markStaffAttendance(handle.db, principal, {
        staffId: ids.staffA!,
        day: shiftDay(TODAY, 1),
        status: "present",
      }),
    ).rejects.toMatchObject({ reason: "future" });
    await markStaffAttendance(handle.db, principal, {
      staffId: ids.staffA!,
      day: shiftDay(TODAY, -1),
      status: "half_day",
      note: "Left at noon",
    });
    // A today-leave for A shows on the register while unmarked.
    const { id } = await requestLeave(handle.db, teacherA, {
      typeId: ids.duty!,
      startsOn: TODAY,
      reason: "Unwell today",
    });
    await decideLeave(handle.db, principal, {
      leaveId: id,
      decision: "approve",
    });
    const register = await staffAttendanceRegister(handle.db, principal, TODAY);
    expect(register.find((r) => r.staffId === ids.staffA)).toMatchObject({
      status: null,
      onLeave: true,
    });
    expect(register.find((r) => r.staffId === ids.staffB)).toMatchObject({
      status: "present",
      selfMarked: true,
    });
    const yesterday = await staffAttendanceRegister(
      handle.db,
      principal,
      shiftDay(TODAY, -1),
    );
    expect(yesterday.find((r) => r.staffId === ids.staffA)!.status).toBe(
      "half_day",
    );
    await expect(
      staffAttendanceRegister(handle.db, teacherA, TODAY),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await staffAttendanceRegister(handle.db, ownerBeta, TODAY)).toEqual(
      [],
    );
  });
});
