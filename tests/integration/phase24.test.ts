import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
} from "@/modules/academics-school";
import { shiftDay } from "@/modules/attendance";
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
import {
  addDraftSlot,
  copyBatchSchedule,
  createClassroom,
  createPeriod,
  createSyllabusUnit,
  deleteDraftSlot,
  getGroupProgress,
  getGroupTimetable,
  listBranchTimetableSetup,
  listMyWeek,
  listPlannerBranches,
  listSlotChoices,
  listSyllabi,
  listTimetableGroups,
  publishGroupTimetable,
  recordLessonProgress,
  retireSlot,
  TimetableConflictError,
  TimetableNotFoundError,
  TimetableStateError,
  TimetableTeacherUnassignedError,
} from "@/modules/timetable";
import { templateClause } from "./template-db";

/**
 * Phase 24 acceptance tests on a real, throwaway PostgreSQL database: timetable model and conflicts (24A.1), editor
 * and publishing (24A.2), syllabus and lesson progress (24B).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p24_${process.pid}_${Date.now()}`;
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
  for (const pair of [ids.pNorthSchool, ids.pSouthSchool, ids.pNorthCoaching]) {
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
    {
      kind: "subject_teacher",
      sectionId: ids.secSouth,
      subjectId: ids.mathsSouth,
    },
  ]);
  teacherB = await teacher("teacher-b@example.in", "Teacher B", [
    { kind: "subject_teacher", sectionId: ids.sec5B, subjectId: ids.maths },
  ]);
  for (const [key, name] of [
    ["staffA", "Teacher A"],
    ["staffB", "Teacher B"],
  ]) {
    const [row] = await sql<{ id: string }>(
      "select id from staff where tenant_id = $1 and full_name = $2",
      [ids.alpha, name],
    );
    ids[key] = row!.id;
  }
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

// ---------------------------------------------------------------- 23A.1

// ---------------------------------------------------------------- 24A.1

const MON = 1;
const s5A = () => ({ sectionId: ids.sec5A! });
const s5B = () => ({ sectionId: ids.sec5B! });
const sSouth = () => ({ sectionId: ids.secSouth! });

describe("timetable model and conflict checks (24A.1)", () => {
  beforeAll(async () => {
    ids.roomN1 = (
      await createClassroom(handle.db, principal, {
        branchId: ids.north!,
        name: "Room 1",
        capacity: 40,
      })
    ).id;
    ids.roomS1 = (
      await createClassroom(handle.db, principal, {
        branchId: ids.south!,
        name: "Room 1",
      })
    ).id;
    ids.period1 = (
      await createPeriod(handle.db, principal, {
        branchId: ids.north!,
        name: "Period 1",
        startsAt: "09:00",
        endsAt: "09:40",
      })
    ).id;
  });

  it("only planners create rooms and periods, and only in their branches", async () => {
    await expect(
      createClassroom(handle.db, teacherA, {
        branchId: ids.north!,
        name: "Lab",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createClassroom(handle.db, coordinatorNorth, {
        branchId: ids.south!,
        name: "Lab",
      }),
    ).rejects.toBeInstanceOf(TimetableNotFoundError);
    await expect(
      createPeriod(handle.db, principal, {
        branchId: ids.north!,
        name: "Bad",
        startsAt: "10:00",
        endsAt: "09:00",
      }),
    ).rejects.toThrow();
    const setup = await listBranchTimetableSetup(
      handle.db,
      principal,
      ids.north!,
    );
    expect(setup.rooms.map((r) => r.label)).toEqual(["Room 1"]);
    expect(setup.periods).toEqual([
      {
        value: ids.period1,
        label: "Period 1",
        startsAt: "09:00",
        endsAt: "09:40",
      },
    ]);
    expect(
      (await listBranchTimetableSetup(handle.db, ownerBeta, ids.north!)).rooms,
    ).toEqual([]);
  });

  it("a slot's teacher must hold the class and subject assignment", async () => {
    await expect(
      addDraftSlot(handle.db, principal, {
        group: s5A(),
        weekday: MON,
        periodId: ids.period1,
        subjectId: ids.maths,
        staffId: ids.staffB,
      }),
    ).rejects.toBeInstanceOf(TimetableTeacherUnassignedError);
    // Teacher A teaches maths in 5A, not science.
    await expect(
      addDraftSlot(handle.db, principal, {
        group: s5A(),
        weekday: MON,
        periodId: ids.period1,
        subjectId: ids.science,
        staffId: ids.staffA,
      }),
    ).rejects.toBeInstanceOf(TimetableTeacherUnassignedError);
    // A south room cannot be used for a north class; teachers cannot plan.
    await expect(
      addDraftSlot(handle.db, principal, {
        group: s5A(),
        weekday: MON,
        periodId: ids.period1,
        classroomId: ids.roomS1,
      }),
    ).rejects.toBeInstanceOf(TimetableNotFoundError);
    await expect(
      addDraftSlot(handle.db, teacherA, {
        group: s5A(),
        weekday: MON,
        startsAt: "09:00",
        endsAt: "09:40",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    ids.slot5A = (
      await addDraftSlot(handle.db, principal, {
        group: s5A(),
        weekday: MON,
        periodId: ids.period1,
        subjectId: ids.maths,
        staffId: ids.staffA,
        classroomId: ids.roomN1,
      })
    ).id;
    expect(
      (await publishGroupTimetable(handle.db, principal, s5A())).published,
    ).toBe(1);
  });

  it("refuses a teacher double booked across two branches until fixed, and allows touching times", async () => {
    ids.southClash = (
      await addDraftSlot(handle.db, principal, {
        group: sSouth(),
        weekday: MON,
        startsAt: "09:20",
        endsAt: "10:00",
        subjectId: ids.mathsSouth,
        staffId: ids.staffA,
        classroomId: ids.roomS1,
      })
    ).id;
    const view = await getGroupTimetable(handle.db, principal, sSouth());
    expect(view!.clashes).toHaveLength(1);
    expect(view!.clashes[0]).toContain("same teacher (Teacher A)");
    const refused = await publishGroupTimetable(
      handle.db,
      principal,
      sSouth(),
    ).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(TimetableConflictError);
    expect((refused as TimetableConflictError).clashes).toHaveLength(1);
    // The database refuses it too, even without the service.
    await expect(
      sql(
        "update timetable_slots set status = 'published', published_by_user_id = $2, published_at = now() where id = $1",
        [ids.southClash, principal.userId],
      ),
    ).rejects.toMatchObject({ constraint: "timetable_slots_conflict" });
    await deleteDraftSlot(handle.db, principal, ids.southClash!);
    await addDraftSlot(handle.db, principal, {
      group: sSouth(),
      weekday: MON,
      startsAt: "09:40",
      endsAt: "10:20",
      subjectId: ids.mathsSouth,
      staffId: ids.staffA,
    });
    expect(
      (await getGroupTimetable(handle.db, principal, sSouth()))!.clashes,
    ).toEqual([]);
    expect(
      (await publishGroupTimetable(handle.db, principal, sSouth())).published,
    ).toBe(1);
  });

  it("finds room clashes and a group in two places, including among drafts", async () => {
    await addDraftSlot(handle.db, principal, {
      group: s5B(),
      weekday: MON,
      startsAt: "09:30",
      endsAt: "10:10",
      subjectId: ids.maths,
      staffId: ids.staffB,
      classroomId: ids.roomN1,
    });
    let view = await getGroupTimetable(handle.db, principal, s5B());
    expect(view!.clashes).toHaveLength(1);
    expect(view!.clashes[0]).toContain("same room (Room 1)");
    const other = await addDraftSlot(handle.db, principal, {
      group: s5B(),
      weekday: MON,
      startsAt: "09:50",
      endsAt: "10:30",
    });
    view = await getGroupTimetable(handle.db, principal, s5B());
    expect(view!.clashes.some((c) => c.includes("same class or batch"))).toBe(
      true,
    );
    await expect(
      publishGroupTimetable(handle.db, principal, s5B()),
    ).rejects.toBeInstanceOf(TimetableConflictError);
    await deleteDraftSlot(handle.db, principal, other.id);
  });

  it("freezes published slots: only retired, never deleted or edited", async () => {
    await expect(
      deleteDraftSlot(handle.db, principal, ids.slot5A!),
    ).rejects.toBeInstanceOf(TimetableStateError);
    await expect(
      sql("delete from timetable_slots where id = $1", [ids.slot5A]),
    ).rejects.toMatchObject({ constraint: "timetable_slots_frozen" });
    await expect(
      sql("update timetable_slots set starts_at = '08:00' where id = $1", [
        ids.slot5A,
      ]),
    ).rejects.toMatchObject({ constraint: "timetable_slots_frozen" });
    await expect(
      sql(
        "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, weekday, starts_at, ends_at, status, created_by_user_id, published_by_user_id, published_at) values ($1, $2, $3, $4, 2, '09:00', '09:40', 'published', $5, $5, now())",
        [ids.alpha, ids.pNorthSchool, ids.north, ids.sec5A, principal.userId],
      ),
    ).rejects.toMatchObject({
      constraint: "timetable_slots_transition_invalid",
    });
  });

  it("teachers read only their groups' published slots and their own week; other institutes see nothing", async () => {
    const mine = await getGroupTimetable(handle.db, teacherA, s5A());
    expect(mine!.canPlan).toBe(false);
    expect(mine!.slots.map((s) => s.id)).toEqual([ids.slot5A]);
    expect(mine!.clashes).toEqual([]);
    expect(await getGroupTimetable(handle.db, teacherB, s5A())).toBeNull();
    // 5B has a draft; teacher B (who teaches 5B) does not see drafts.
    expect(
      (await getGroupTimetable(handle.db, teacherB, s5B()))!.slots,
    ).toEqual([]);
    const week = await listMyWeek(handle.db, teacherA);
    expect(week.map((s) => `${s.startsAt} ${s.groupLabel}`)).toEqual([
      "09:00 Class 5 A",
      "09:40 Class 5 A",
    ]);
    expect(await listMyWeek(handle.db, accountant)).toEqual([]);
    expect(await getGroupTimetable(handle.db, ownerBeta, s5A())).toBeNull();
    expect(
      await getGroupTimetable(handle.db, coordinatorNorth, sSouth()),
    ).toBeNull();
  });

  it("retires a published slot, and copies a batch's advertised schedule as drafts", async () => {
    await retireSlot(handle.db, principal, ids.slot5A!);
    await expect(
      retireSlot(handle.db, principal, ids.slot5A!),
    ).rejects.toBeInstanceOf(TimetableStateError);
    expect(
      (await getGroupTimetable(handle.db, teacherA, s5A()))!.slots,
    ).toEqual([]);
    expect(
      (await copyBatchSchedule(handle.db, principal, ids.evening!)).added,
    ).toBe(1);
    const batch = await getGroupTimetable(handle.db, principal, {
      batchId: ids.evening!,
    });
    expect(
      batch!.slots.map((s) => [s.weekday, s.startsAt, s.endsAt, s.status]),
    ).toEqual([[1, "16:00", "17:30", "draft"]]);
  });
});

// ---------------------------------------------------------------- 24A.2

describe("timetable editor choices (24A.2)", () => {
  it("lists groups by role: planners their branches, teachers what they teach", async () => {
    const keys = async (c: AccessContext) =>
      (await listTimetableGroups(handle.db, c)).map((g) => g.key).sort();
    expect(await keys(principal)).toEqual(
      [
        `section:${ids.sec5A}`,
        `section:${ids.sec5B}`,
        `section:${ids.secSouth}`,
        `batch:${ids.evening}`,
      ].sort(),
    );
    expect(await keys(coordinatorNorth)).toEqual(
      [
        `section:${ids.sec5A}`,
        `section:${ids.sec5B}`,
        `batch:${ids.evening}`,
      ].sort(),
    );
    expect(await keys(teacherB)).toEqual([`section:${ids.sec5B}`]);
    expect(await keys(accountant)).toEqual([]);
    expect(
      (await listPlannerBranches(handle.db, coordinatorNorth)).map(
        (b) => b.label,
      ),
    ).toEqual(["North"]);
    expect(await listPlannerBranches(handle.db, teacherA)).toEqual([]);
  });

  it("offers the group's own teachers and subjects only, to planners only", async () => {
    const choices = await listSlotChoices(handle.db, principal, s5B());
    expect(choices.teachers.map((t) => t.label)).toEqual([
      "Teacher A",
      "Teacher B",
    ]);
    expect(choices.subjects.map((s) => s.label)).toEqual([
      "Mathematics",
      "Science",
    ]);
    expect(await listSlotChoices(handle.db, teacherA, s5B())).toEqual({
      teachers: [],
      subjects: [],
    });
    expect(
      await listSlotChoices(handle.db, coordinatorNorth, sSouth()),
    ).toEqual({ teachers: [], subjects: [] });
  });

  it("names what clashes in the refusal message", async () => {
    await addDraftSlot(handle.db, principal, {
      group: s5A(),
      weekday: 2,
      startsAt: "10:00",
      endsAt: "10:40",
      classroomId: ids.roomN1,
    });
    await publishGroupTimetable(handle.db, principal, s5A());
    await addDraftSlot(handle.db, principal, {
      group: s5B(),
      weekday: 2,
      startsAt: "10:20",
      endsAt: "11:00",
      classroomId: ids.roomN1,
    });
    const error = await publishGroupTimetable(
      handle.db,
      principal,
      s5B(),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TimetableConflictError);
    expect((error as Error).message).toContain(
      "Tuesday 10:20–11:00 Class 5 B clashes with 10:00–10:40 Class 5 A: same room (Room 1).",
    );
  });
});

// ---------------------------------------------------------------- 24B

describe("syllabus units and lesson progress (24B)", () => {
  beforeAll(async () => {
    ids.uFractions = (
      await createSyllabusUnit(handle.db, principal, {
        subjectId: ids.maths!,
        title: "Fractions",
      })
    ).id;
    ids.uDecimals = (
      await createSyllabusUnit(handle.db, coordinatorNorth, {
        subjectId: ids.maths!,
        title: "Decimals",
      })
    ).id;
    ids.uPlants = (
      await createSyllabusUnit(handle.db, principal, {
        subjectId: ids.science!,
        title: "Plants",
      })
    ).id;
    ids.uMotion = (
      await createSyllabusUnit(handle.db, principal, {
        subjectId: ids.physics!,
        title: "Motion",
      })
    ).id;
  });

  it("only planners in the subject's branch write units", async () => {
    await expect(
      createSyllabusUnit(handle.db, coordinatorNorth, {
        subjectId: ids.mathsSouth!,
        title: "Fractions",
      }),
    ).rejects.toBeInstanceOf(TimetableNotFoundError);
    await expect(
      createSyllabusUnit(handle.db, teacherA, {
        subjectId: ids.maths!,
        title: "Ratios",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createSyllabusUnit(handle.db, principal, {
        subjectId: ids.maths!,
        title: "  fractions ",
      }),
    ).rejects.toMatchObject({
      cause: { constraint: "syllabus_units_subject_title_lower_key" },
    });
    const syllabi = await listSyllabi(handle.db, coordinatorNorth);
    const maths = syllabi.find((s) => s.subjectId === ids.maths)!;
    expect(maths.units.map((u) => u.title)).toEqual(["Fractions", "Decimals"]);
    expect(syllabi.some((s) => s.subjectId === ids.mathsSouth)).toBe(false);
    expect(await listSyllabi(handle.db, teacherA)).toEqual([]);
  });

  it("a teacher records progress only for a group and subject they teach", async () => {
    const record = (
      c: AccessContext,
      unitId: string,
      group: object,
      status = "completed",
    ) =>
      recordLessonProgress(handle.db, c, {
        unitId,
        group: group as never,
        status: status as never,
      });
    await record(teacherA, ids.uFractions!, s5A(), "in_progress");
    await record(teacherA, ids.uFractions!, s5A(), "completed");
    await record(teacherA, ids.uMotion!, { batchId: ids.evening! });
    // Not their class, not their subject (class teacher of 5B is not enough), wrong program, not a teacher.
    for (const [c, unitId, group] of [
      [teacherB, ids.uFractions!, s5A()],
      [teacherA, ids.uPlants!, s5A()],
      [teacherA, ids.uPlants!, s5B()],
      [teacherA, ids.uFractions!, { batchId: ids.evening! }],
    ] as const) {
      await expect(record(c, unitId, group)).rejects.toBeInstanceOf(
        TimetableNotFoundError,
      );
    }
    await expect(
      record(principal, ids.uFractions!, s5A()),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      record(teacherA, ids.uFractions!, s5A(), "done"),
    ).rejects.toThrow();
    const rows = await sql<{ status: string; completed_on: string | null }>(
      "select status, completed_on::text from lesson_progress where unit_id = $1 and section_id = $2",
      [ids.uFractions, ids.sec5A],
    );
    expect(rows).toEqual([{ status: "completed", completed_on: TODAY }]);
    const audits = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'lesson_progress.recorded' and tenant_id = $1",
      [ids.alpha],
    );
    expect(audits[0]!.n).toBe(3);
  });

  it("shows progress to the group's planners and teachers only, marking what each may update", async () => {
    const planner = await getGroupProgress(handle.db, principal, s5A());
    expect(
      planner!.subjects.map((s) => [
        s.subjectName,
        s.completed,
        s.total,
        s.canRecord,
      ]),
    ).toEqual([
      ["Mathematics", 1, 2, false],
      ["Science", 0, 1, false],
    ]);
    expect(planner!.subjects[0]!.units.map((u) => u.status)).toEqual([
      "completed",
      "planned",
    ]);
    const teacher = await getGroupProgress(handle.db, teacherA, s5A());
    expect(teacher!.subjects.map((s) => s.canRecord)).toEqual([true, false]);
    // The batch only follows its course's subjects (physics, not chemistry).
    const batch = await getGroupProgress(handle.db, teacherA, {
      batchId: ids.evening!,
    });
    expect(batch!.subjects.map((s) => [s.subjectName, s.completed])).toEqual([
      ["Physics", 1],
    ]);
    expect(await getGroupProgress(handle.db, teacherB, s5A())).toBeNull();
    expect(
      await getGroupProgress(handle.db, coordinatorNorth, sSouth()),
    ).toBeNull();
    expect(await getGroupProgress(handle.db, accountant, s5A())).toBeNull();
    expect(await getGroupProgress(handle.db, ownerBeta, s5A())).toBeNull();
  });

  it("never deletes progress or a unit that has it", async () => {
    await expect(
      sql("delete from lesson_progress where unit_id = $1", [ids.uFractions]),
    ).rejects.toMatchObject({ constraint: "lesson_progress_never_deleted" });
    await expect(
      sql("delete from syllabus_units where id = $1", [ids.uFractions]),
    ).rejects.toMatchObject({ constraint: "syllabus_units_in_use" });
    await expect(
      sql("update lesson_progress set section_id = $2 where unit_id = $1", [
        ids.uFractions,
        ids.sec5B,
      ]),
    ).rejects.toMatchObject({ constraint: "lesson_progress_identity_frozen" });
    await expect(
      sql("update lesson_progress set completed_on = null where unit_id = $1", [
        ids.uFractions,
      ]),
    ).rejects.toMatchObject({ constraint: "lesson_progress_completed_valid" });
  });
});
