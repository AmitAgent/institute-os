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
  archiveSchoolSection,
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  createSubject,
  restoreSchoolSection,
} from "@/modules/academics-school";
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
  AssignmentAlreadyEndedError,
  AssignmentOverlapError,
  ClassTeacherTakenError,
  InvalidEndDateError,
  NoStaffAssignmentError,
  StaffAssignmentNotFoundError,
  StaffUnavailableError,
  TeachingGroupUnavailableError,
  TeachingSubjectMismatchError,
  archiveStaff,
  assignStaffToBranchProgram,
  assignTeacher,
  canTeachGroup,
  createStaff,
  endStaffAssignment,
  endTeacherAssignment,
  linkStaffAccount,
  listMyTeacherAssignments,
  listStaffAssignments,
  listTeacherAssignments,
  listTeachableStaff,
  restoreStaff,
  updateStaff,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 14B.1 acceptance tests on a real, throwaway PostgreSQL database: staff and teacher assignments, what the
 * database refuses, and the allow and deny matrix of canTeachGroup.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_teach_${process.pid}_${Date.now()}`;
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
let principalNorth: AccessContext; // academics.manage + staff.read, limited to north
let teacherA: AccessContext; // teaches in north and south
let teacherB: AccessContext;
let teacherNorthOnly: AccessContext; // membership limited to north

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

const DAY = "2026-06-15";
const START = "2026-04-01";
const slot = { weekday: 1, startsAt: "16:00", endsAt: "17:30" };

async function newStaff(homeBranchId: string, context?: AccessContext) {
  const { id } = await createStaff(handle.db, owner, {
    fullName: `Teacher ${Math.random().toString(36).slice(2, 8)}`,
    homeBranchId,
    employmentStatus: "active",
  });
  if (context)
    await linkStaffAccount(handle.db, owner, id, context.membershipId);
  return id;
}
const place = (staffId: string, branchProgramId: string, extra = {}) =>
  assignStaffToBranchProgram(handle.db, owner, {
    staffId,
    branchProgramId,
    startsOn: START,
    ...extra,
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
  owner = await contextOf(ownerAlphaId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);

  ids.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
  ).id;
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
  ids.pNorthSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.school,
    })
  ).id;
  ids.pSouthSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.south,
      programId: ids.school,
    })
  ).id;
  ids.pNorthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.coaching,
    })
  ).id;
  ids.betaBranch = (
    await createBranch(handle.db, ownerBeta, { code: "main", name: "Main" })
  ).id;

  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "2026-27",
      startsOn: "2026-04-01",
      endsOn: "2027-03-31",
    })
  ).id;
  ids.classNorth = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 5",
    })
  ).id;
  ids.classSouth = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Class 5",
    })
  ).id;
  ids.secNorthA = (
    await createSchoolSection(handle.db, owner, {
      classId: ids.classNorth,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.secNorthB = (
    await createSchoolSection(handle.db, owner, {
      classId: ids.classNorth,
      academicYearId: ids.year,
      name: "B",
    })
  ).id;
  ids.secSouth = (
    await createSchoolSection(handle.db, owner, {
      classId: ids.classSouth,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.mathNorth = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Mathematics",
    })
  ).id;
  ids.scienceNorth = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Science",
    })
  ).id;
  ids.mathSouth = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Mathematics",
    })
  ).id;
  ids.physics = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "Physics",
    })
  ).id;
  ids.chemistry = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "Chemistry",
    })
  ).id;
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "JEE Foundation",
    })
  ).id;
  ids.otherCourse = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "NEET",
    })
  ).id;
  await linkSubjectToCourse(handle.db, owner, ids.course, ids.physics);
  ids.batch = (
    await createBatch(handle.db, owner, {
      courseId: ids.course,
      name: "Evening",
      slots: [slot],
    })
  ).id;
  ids.otherBatch = (
    await createBatch(handle.db, owner, {
      courseId: ids.otherCourse,
      name: "Morning",
      slots: [slot],
    })
  ).id;

  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherAId = await member(ids.alpha, "teacher-a@example.in", "teacher");
  const teacherBId = await member(ids.alpha, "teacher-b@example.in", "teacher");
  const northOnlyId = await member(
    ids.alpha,
    "teacher-n@example.in",
    "teacher",
  );
  for (const userId of [principalId, northOnlyId]) {
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId, branchIds: [ids.north] },
      script,
    );
  }
  principalNorth = await contextOf(principalId, ids.alpha);
  teacherA = await contextOf(teacherAId, ids.alpha);
  teacherB = await contextOf(teacherBId, ids.alpha);
  teacherNorthOnly = await contextOf(northOnlyId, ids.alpha);

  // Teacher A: home north, works in north school, north coaching and south school.
  ids.staffA = await newStaff(ids.north, teacherA);
  ids.saANorth = (await place(ids.staffA, ids.pNorthSchool)).id;
  await place(ids.staffA, ids.pNorthCoaching);
  await place(ids.staffA, ids.pSouthSchool);
  ids.taClass = (
    await assignTeacher(handle.db, owner, {
      staffId: ids.staffA,
      kind: "class_teacher",
      sectionId: ids.secNorthA,
      startsOn: START,
    })
  ).id;
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffA,
    kind: "subject_teacher",
    sectionId: ids.secSouth,
    subjectId: ids.mathSouth,
    startsOn: START,
  });
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffA,
    kind: "subject_teacher",
    batchId: ids.batch,
    subjectId: ids.physics,
    startsOn: START,
    endsOn: "2026-12-31",
  });

  // Teacher B: north school only, Science in North 5B.
  ids.staffB = await newStaff(ids.north, teacherB);
  await place(ids.staffB, ids.pNorthSchool);
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffB,
    kind: "subject_teacher",
    sectionId: ids.secNorthB,
    subjectId: ids.scienceNorth,
    startsOn: START,
  });

  // A north-limited membership whose staff record teaches in the south.
  ids.staffN = await newStaff(ids.south, teacherNorthOnly);
  await place(ids.staffN, ids.pSouthSchool);
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffN,
    kind: "subject_teacher",
    sectionId: ids.secSouth,
    subjectId: ids.mathSouth,
    startsOn: START,
  });
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const teach = (
  context: AccessContext,
  group: Parameters<typeof canTeachGroup>[2],
  on = DAY,
) => canTeachGroup(handle.db, context, group, on);

describe("canTeachGroup: allow", () => {
  it("class teacher of a section, without a subject", async () => {
    expect(await teach(teacherA, { sectionId: ids.secNorthA })).toBe(true);
  });
  it("subject teacher in another branch (a teacher in two branches)", async () => {
    expect(
      await teach(teacherA, {
        sectionId: ids.secSouth,
        subjectId: ids.mathSouth,
      }),
    ).toBe(true);
    expect(await teach(teacherA, { sectionId: ids.secSouth })).toBe(true);
  });
  it("subject teacher of a batch, on the first and on the last day", async () => {
    expect(
      await teach(
        teacherA,
        { batchId: ids.batch, subjectId: ids.physics },
        START,
      ),
    ).toBe(true);
    expect(await teach(teacherA, { batchId: ids.batch }, "2026-12-31")).toBe(
      true,
    );
  });
});

describe("canTeachGroup: deny", () => {
  it("before the start and after the last day", async () => {
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA }, "2026-03-31"),
    ).toBe(false);
    expect(await teach(teacherA, { batchId: ids.batch }, "2027-01-01")).toBe(
      false,
    );
  });
  it("a subject question is not answered by being class teacher", async () => {
    expect(
      await teach(teacherA, {
        sectionId: ids.secNorthA,
        subjectId: ids.mathNorth,
      }),
    ).toBe(false);
  });
  it("another subject in the same batch", async () => {
    expect(
      await teach(teacherA, { batchId: ids.batch, subjectId: ids.chemistry }),
    ).toBe(false);
  });
  it("another teacher's group", async () => {
    expect(await teach(teacherB, { sectionId: ids.secNorthA })).toBe(false);
    expect(await teach(teacherA, { sectionId: ids.secNorthB })).toBe(false);
    expect(
      await teach(teacherB, {
        sectionId: ids.secNorthB,
        subjectId: ids.scienceNorth,
      }),
    ).toBe(true);
  });
  it("a group in a branch outside the person's own branch scope", async () => {
    expect(await teach(teacherNorthOnly, { sectionId: ids.secSouth })).toBe(
      false,
    );
  });
  it("someone with no staff record, and another institute", async () => {
    expect(await teach(owner, { sectionId: ids.secNorthA })).toBe(false);
    expect(await teach(ownerBeta, { sectionId: ids.secNorthA })).toBe(false);
  });
  it("malformed ids and dates", async () => {
    expect(await teach(teacherA, { sectionId: "nope" })).toBe(false);
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA, subjectId: "x" }),
    ).toBe(false);
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA }, "15/06/2026"),
    ).toBe(false);
  });
  it("an archived section, until it is restored", async () => {
    await archiveSchoolSection(handle.db, owner, ids.secNorthA);
    expect(await teach(teacherA, { sectionId: ids.secNorthA })).toBe(false);
    await restoreSchoolSection(handle.db, owner, ids.secNorthA);
    expect(await teach(teacherA, { sectionId: ids.secNorthA })).toBe(true);
  });
  it("an archived staff record, or one marked as left", async () => {
    await archiveStaff(handle.db, owner, ids.staffB);
    expect(await teach(teacherB, { sectionId: ids.secNorthB })).toBe(false);
    await restoreStaff(handle.db, owner, ids.staffB);
    expect(await teach(teacherB, { sectionId: ids.secNorthB })).toBe(true);
    const [row] = await sql<{ full_name: string }>(
      "select full_name from staff where id = $1",
      [ids.staffB],
    );
    await updateStaff(handle.db, owner, ids.staffB, {
      fullName: row!.full_name,
      homeBranchId: ids.north,
      employmentStatus: "left",
    });
    expect(await teach(teacherB, { sectionId: ids.secNorthB })).toBe(false);
  });
  it("an ended teacher assignment, from the day after its last day", async () => {
    const staffId = await newStaff(ids.north);
    await place(staffId, ids.pNorthSchool);
    const { id } = await assignTeacher(handle.db, owner, {
      staffId,
      kind: "subject_teacher",
      sectionId: ids.secNorthB,
      subjectId: ids.mathNorth,
      startsOn: START,
    });
    expect(
      await endTeacherAssignment(handle.db, owner, id, {
        endsOn: "2026-06-30",
      }),
    ).toEqual({ change: "ended", endsOn: "2026-06-30" });
    await expect(
      endTeacherAssignment(handle.db, owner, id),
    ).rejects.toBeInstanceOf(AssignmentAlreadyEndedError);
  });
  it("an ended staff assignment ends teaching in that branch and program", async () => {
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA }, "2026-08-01"),
    ).toBe(true);
    await endStaffAssignment(handle.db, owner, ids.saANorth, {
      endsOn: "2026-07-31",
    });
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA }, "2026-07-31"),
    ).toBe(true);
    expect(
      await teach(teacherA, { sectionId: ids.secNorthA }, "2026-08-01"),
    ).toBe(false);
    // Other pairs are not affected.
    expect(
      await teach(teacherA, { sectionId: ids.secSouth }, "2026-08-01"),
    ).toBe(true);
  });
});

describe("assigning teachers", () => {
  it("needs a staff assignment for the group's branch and program", async () => {
    const staffId = await newStaff(ids.north);
    await expect(
      assignTeacher(handle.db, owner, {
        staffId,
        kind: "subject_teacher",
        sectionId: ids.secNorthB,
        subjectId: ids.mathNorth,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(NoStaffAssignmentError);
    await place(staffId, ids.pNorthSchool, { startsOn: "2026-05-01" });
    await expect(
      assignTeacher(handle.db, owner, {
        staffId,
        kind: "subject_teacher",
        sectionId: ids.secNorthB,
        subjectId: ids.mathNorth,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(NoStaffAssignmentError);
  });
  it("refuses the same assignment twice for overlapping dates, and a second class teacher", async () => {
    const staffId = await newStaff(ids.north);
    await place(staffId, ids.pNorthSchool);
    await expect(
      assignTeacher(handle.db, owner, {
        staffId: ids.staffA,
        kind: "subject_teacher",
        sectionId: ids.secSouth,
        subjectId: ids.mathSouth,
        startsOn: "2026-09-01",
      }),
    ).rejects.toBeInstanceOf(AssignmentOverlapError);
    await expect(
      assignTeacher(handle.db, owner, {
        staffId,
        kind: "class_teacher",
        sectionId: ids.secNorthA,
        startsOn: "2026-09-01",
      }),
    ).rejects.toBeInstanceOf(ClassTeacherTakenError);
  });
  it("refuses a subject from another program, or not linked to the batch's course", async () => {
    await expect(
      assignTeacher(handle.db, owner, {
        staffId: ids.staffA,
        kind: "subject_teacher",
        sectionId: ids.secSouth,
        subjectId: ids.mathNorth,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(TeachingSubjectMismatchError);
    await expect(
      assignTeacher(handle.db, owner, {
        staffId: ids.staffA,
        kind: "subject_teacher",
        batchId: ids.batch,
        subjectId: ids.chemistry,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(TeachingSubjectMismatchError);
  });
  it("respects the assigner's branch scope, and lets a principal assign a visiting teacher", async () => {
    await expect(
      assignTeacher(handle.db, principalNorth, {
        staffId: ids.staffN,
        kind: "subject_teacher",
        sectionId: ids.secSouth,
        subjectId: ids.mathSouth,
        startsOn: "2027-01-01",
      }),
    ).rejects.toBeInstanceOf(TeachingGroupUnavailableError);
    const visiting = await newStaff(ids.south);
    await place(visiting, ids.pNorthSchool);
    const { id } = await assignTeacher(handle.db, principalNorth, {
      staffId: visiting,
      kind: "subject_teacher",
      sectionId: ids.secNorthB,
      subjectId: ids.mathNorth,
      startsOn: START,
    });
    expect(id).toBeTruthy();
    await expect(
      assignStaffToBranchProgram(handle.db, principalNorth, {
        staffId: visiting,
        branchProgramId: ids.pNorthSchool,
        startsOn: "2027-01-01",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
  it("refuses another institute's staff, and teachers cannot assign anyone", async () => {
    const [beta] = await sql<{ id: string }>(
      "insert into staff (tenant_id, home_branch_id, full_name) values ($1, $2, 'Beta Person') returning id",
      [ids.beta, ids.betaBranch],
    );
    await expect(
      assignTeacher(handle.db, owner, {
        staffId: beta!.id,
        kind: "class_teacher",
        sectionId: ids.secNorthB,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(StaffUnavailableError);
    await expect(
      assignTeacher(handle.db, teacherA, {
        staffId: ids.staffA,
        kind: "class_teacher",
        sectionId: ids.secNorthB,
        startsOn: START,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
  it("checks end dates, and another institute cannot end anything", async () => {
    const staffId = await newStaff(ids.north);
    const { id } = await place(staffId, ids.pNorthSchool, {
      endsOn: "2026-12-31",
    });
    await expect(
      endStaffAssignment(handle.db, owner, id, { endsOn: "2026-03-01" }),
    ).rejects.toBeInstanceOf(InvalidEndDateError);
    await expect(
      endStaffAssignment(handle.db, owner, id, { endsOn: "2027-01-01" }),
    ).rejects.toBeInstanceOf(InvalidEndDateError);
    await expect(
      endStaffAssignment(handle.db, ownerBeta, id),
    ).rejects.toBeInstanceOf(StaffAssignmentNotFoundError);
    await expect(
      endStaffAssignment(handle.db, owner, "nope"),
    ).rejects.toBeInstanceOf(StaffAssignmentNotFoundError);
  });
});

describe("listing assignments", () => {
  it("offers only current staff placed at the pair on that day, in the person's branches (14B.2)", async () => {
    const placedLater = await newStaff(ids.north);
    await place(placedLater, ids.pNorthSchool, { startsOn: "2026-09-01" });
    const names = async (context: AccessContext, pair: string, on = DAY) =>
      (await listTeachableStaff(handle.db, context, pair, { on })).map(
        (s) => s.id,
      );
    const north = await names(owner, ids.pNorthSchool);
    expect(north).toContain(ids.staffA);
    expect(north).not.toContain(placedLater);
    expect(await names(owner, ids.pNorthSchool, "2026-09-01")).toContain(
      placedLater,
    );
    expect(await names(principalNorth, ids.pSouthSchool)).toEqual([]);
    expect(await names(ownerBeta, ids.pNorthSchool)).toEqual([]);
    expect(await names(owner, "nope")).toEqual([]);
    await expect(
      listTeachableStaff(handle.db, teacherA, ids.pNorthSchool),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("a teacher lists their own current assignments without any staff permission", async () => {
    const mine = await listMyTeacherAssignments(handle.db, teacherA, {
      on: DAY,
    });
    expect(mine.map((a) => a.groupLabel).sort()).toEqual(
      [
        "Class 5 A (2026-27)",
        "Class 5 A (2026-27)",
        "JEE Foundation – Evening",
      ].sort(),
    );
    expect(mine.every((a) => a.staffId === ids.staffA)).toBe(true);
    await expect(
      listTeacherAssignments(handle.db, teacherA, { staffId: ids.staffA }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
  it("a branch-limited principal sees only assignments in their branches", async () => {
    const rows = await listTeacherAssignments(
      handle.db,
      principalNorth,
      { staffId: ids.staffA },
      { on: DAY },
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((a) => a.branchId === ids.north)).toBe(true);
    const staffRows = await listStaffAssignments(
      handle.db,
      principalNorth,
      ids.staffA,
      { includeEnded: true },
    );
    expect(staffRows.every((a) => a.branchId === ids.north)).toBe(true);
  });
  it("another institute sees nothing", async () => {
    expect(
      await listTeacherAssignments(
        handle.db,
        ownerBeta,
        { sectionId: ids.secNorthA },
        { includeEnded: true },
      ),
    ).toEqual([]);
  });
});

describe("what the database refuses", () => {
  const base = () => ({
    tenant_id: ids.alpha,
    staff_id: ids.staffA,
    kind: "subject_teacher",
    branch_program_id: ids.pNorthSchool,
    branch_id: ids.north,
    starts_on: "2028-01-01",
    created_by_user_id: owner.userId,
  });
  const insert = (values: Record<string, unknown>) => {
    const row: Record<string, unknown> = { ...base(), ...values };
    for (const key of Object.keys(row))
      if (row[key] === undefined) delete row[key];
    const keys = Object.keys(row);
    return handle.pool.query(
      `insert into teacher_assignments (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
      Object.values(row),
    );
  };

  it("both a section and a batch, or neither", async () => {
    await expect(
      insert({
        section_id: ids.secNorthB,
        batch_id: ids.batch,
        course_id: ids.course,
        subject_id: ids.mathNorth,
      }),
    ).rejects.toThrow(/teacher_assignments_one_target/);
    await expect(insert({ subject_id: ids.mathNorth })).rejects.toThrow(
      /teacher_assignments_one_target/,
    );
  });
  it("a class teacher with a subject, or of a batch", async () => {
    await expect(
      insert({
        kind: "class_teacher",
        section_id: ids.secNorthB,
        subject_id: ids.mathNorth,
      }),
    ).rejects.toThrow(/teacher_assignments_kind_shape/);
    await expect(
      insert({
        kind: "class_teacher",
        batch_id: ids.batch,
        course_id: ids.course,
        branch_program_id: ids.pNorthCoaching,
      }),
    ).rejects.toThrow(/teacher_assignments_kind_shape/);
  });
  it("a section, subject or course from another pair or branch", async () => {
    await expect(
      insert({ section_id: ids.secSouth, subject_id: ids.mathNorth }),
    ).rejects.toThrow(/teacher_assignments_section_fk/);
    await expect(
      insert({ section_id: ids.secNorthB, subject_id: ids.mathSouth }),
    ).rejects.toThrow(/teacher_assignments_subject_fk/);
    await expect(
      insert({
        batch_id: ids.batch,
        course_id: ids.course,
        subject_id: ids.physics,
      }),
    ).rejects.toThrow(/teacher_assignments_course_fk/);
    await expect(
      insert({
        branch_program_id: ids.pNorthCoaching,
        batch_id: ids.batch,
        course_id: ids.otherCourse,
        subject_id: ids.physics,
      }),
    ).rejects.toThrow(/teacher_assignments_batch_fk/);
  });
  it("another institute's staff or pair", async () => {
    const [beta] = await sql<{ id: string }>(
      "select id from staff where tenant_id = $1 limit 1",
      [ids.beta],
    );
    await expect(
      insert({
        staff_id: beta!.id,
        section_id: ids.secNorthB,
        subject_id: ids.mathNorth,
      }),
    ).rejects.toThrow(/teacher_assignments_staff_fk/);
    await expect(
      handle.pool.query(
        "insert into staff_assignments (tenant_id, staff_id, branch_program_id, branch_id, starts_on, created_by_user_id) values ($1, $2, $3, $4, '2028-01-01', $5)",
        [ids.beta, beta!.id, ids.pNorthSchool, ids.north, owner.userId],
      ),
    ).rejects.toThrow(/staff_assignments_pair_fk/);
  });
  it("an end before the start", async () => {
    await expect(
      insert({
        section_id: ids.secNorthB,
        subject_id: ids.mathNorth,
        ends_on: "2027-12-31",
      }),
    ).rejects.toThrow(/teacher_assignments_dates_valid/);
  });
  it("any change but ending, any change after ending, and deleting", async () => {
    const { rows } = await insert({
      section_id: ids.secNorthB,
      subject_id: ids.scienceNorth,
    });
    const id = rows[0].id as string;
    await expect(
      handle.pool.query(
        "update teacher_assignments set subject_id = $2 where id = $1",
        [id, ids.mathNorth],
      ),
    ).rejects.toThrow(/only change allowed on a teacher assignment/);
    await expect(
      handle.pool.query("delete from teacher_assignments where id = $1", [id]),
    ).rejects.toThrow(/teacher assignments are kept as history/);
    await handle.pool.query(
      "update teacher_assignments set ends_on = '2028-02-01', ended_at = now(), ended_by_user_id = $2 where id = $1",
      [id, owner.userId],
    );
    await expect(
      handle.pool.query(
        "update teacher_assignments set ends_on = '2028-01-15', ended_at = now(), ended_by_user_id = $2 where id = $1",
        [id, owner.userId],
      ),
    ).rejects.toThrow(/ended teacher assignment is history/);
    await expect(
      handle.pool.query("delete from staff_assignments where staff_id = $1", [
        ids.staffA,
      ]),
    ).rejects.toThrow(/staff assignments are kept as history/);
  });
});
