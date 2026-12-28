import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  AcademicsNotFoundError,
  EnrollmentNotActiveError,
  ParentArchivedError,
  PlacementMismatchError,
  SameYearError,
  archiveAcademicYear,
  archiveSchoolClass,
  archiveSchoolSection,
  copySectionsToYear,
  countStudentsBySection,
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  listPlaceableSections,
  listPlacementsForEnrollment,
  listSectionRoster,
  placeEnrollmentInSection,
  removeEnrollmentPlacement,
  restoreAcademicYear,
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
  createBatch,
  createCourse,
  assignEnrollmentToBatch,
} from "@/modules/academics-coaching";
import { createGuardian } from "@/modules/students/guardians";
import { listStudentRows } from "@/modules/students/student-list";
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { EnrollmentNotFoundError } from "@/modules/students/errors";
import { templateClause } from "./template-db";

/**
 * Phase 12 part B acceptance tests on a real, throwaway PostgreSQL database: placing a school enrollment in an
 * academic year, class and section, its history, tenant and branch isolation, copying sections to a new year, and
 * what the database itself refuses (ADR-0012).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_place_${process.pid}_${Date.now()}`;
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
let principal: AccessContext; // academics.manage but NOT enrollments.manage
let assistant: AccessContext; // enrollments.manage + academics.read, all branches
let assistantNorth: AccessContext; // the same, limited to the north branch
let principalNorth: AccessContext; // academics.manage, limited to the north branch
let teacher: AccessContext; // academics.read + students.read only
let accountant: AccessContext; // students.read only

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
const count = async (table: string, where = "true", params: unknown[] = []) =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from ${table} where ${where}`,
        params,
      )
    )[0]!.n,
  );
async function rawFails(text: string, params: unknown[], pattern: RegExp) {
  await expect(handle.pool.query(text, params)).rejects.toThrow(pattern);
}

let counter = 0;
const unique = (base: string) => `${base} ${++counter}`;
let yearCounter = 2050;
/** A year disjoint from every other one the tests make (two active years may not overlap). */
async function makeYear(ctx = owner) {
  const y = yearCounter;
  yearCounter += 2;
  return (
    await createAcademicYear(handle.db, ctx, {
      name: unique("Year"),
      startsOn: `${y}-04-01`,
      endsOn: `${y + 1}-03-31`,
    })
  ).id;
}
async function makeClass(pair = ids.pNorthSchool, ctx = owner) {
  return (
    await createSchoolClass(handle.db, ctx, {
      branchProgramId: pair,
      name: unique("Class"),
    })
  ).id;
}
async function makeSection(
  classId: string,
  yearId: string,
  name = "A",
  ctx = owner,
) {
  return (
    await createSchoolSection(handle.db, ctx, {
      classId,
      academicYearId: yearId,
      name,
    })
  ).id;
}
/** A class, a year and two sections (A, B) of it, at the north school unless told otherwise. */
async function structure(pair = ids.pNorthSchool, ctx = owner) {
  const yearId = await makeYear(ctx);
  const classId = await makeClass(pair, ctx);
  const a = await makeSection(classId, yearId, "A", ctx);
  const b = await makeSection(classId, yearId, "B", ctx);
  return { yearId, classId, a, b };
}
async function makeEnrollment(
  pair = ids.pNorthSchool,
  branch = ids.north,
  tenant = ids.alpha,
  activator = owner.userId,
) {
  const [student] = await sql<{ id: string }>(
    "insert into students (tenant_id, full_name) values ($1, $2) returning id",
    [tenant, unique("Pupil")],
  );
  const [row] = await sql<{ id: string }>(
    "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5) returning id",
    [tenant, student!.id, pair, branch, activator],
  );
  return { studentId: student!.id, enrollmentId: row!.id };
}
const currentRows = (enrollmentId: string) =>
  sql<{ section_id: string; academic_year_id: string }>(
    "select section_id, academic_year_id from enrollment_placements where enrollment_id = $1 and ended_at is null order by placed_at",
    [enrollmentId],
  );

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
  const ownerAlpha = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlpha },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const assistantId = await member(
    ids.alpha,
    "assistant@example.in",
    "admission_assistant",
  );
  const assistantNorthId = await member(
    ids.alpha,
    "assistant-north@example.in",
    "admission_assistant",
  );
  const principalNorthId = await member(
    ids.alpha,
    "principal-north@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const accountantId = await member(
    ids.alpha,
    "accountant@example.in",
    "accountant",
  );

  owner = await contextOf(ownerAlpha, ids.alpha);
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
  ids.betaProgram = (
    await createProgram(handle.db, ownerBeta, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pBeta = (
    await offerProgramAtBranch(handle.db, ownerBeta, {
      branchId: ids.betaBranch,
      programId: ids.betaProgram,
    })
  ).id;
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: assistantNorthId, branchIds: [ids.north] },
    script,
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: principalNorthId, branchIds: [ids.north] },
    script,
  );
  principal = await contextOf(principalId, ids.alpha);
  principalNorth = await contextOf(principalNorthId, ids.alpha);
  assistant = await contextOf(assistantId, ids.alpha);
  assistantNorth = await contextOf(assistantNorthId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  accountant = await contextOf(accountantId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("permissions", () => {
  it("placing needs enrollments.manage and academics.read; the principal can manage structure but not place", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    for (const who of [principal, teacher, accountant]) {
      await expect(
        placeEnrollmentInSection(handle.db, who, {
          enrollmentId,
          sectionId: a,
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(
      removeEnrollmentPlacement(handle.db, teacher, {
        enrollmentId,
        academicYearId: owner.tenantId,
        reason: "mistake",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listPlaceableSections(handle.db, teacher, enrollmentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await count("enrollment_placements")).toBe(0);
  });

  it("reading placements needs students.read; counts need academics.read; the roster needs both", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    // The accountant reads students but not academics; the teacher reads both but cannot place.
    await expect(
      listPlacementsForEnrollment(handle.db, accountant, enrollmentId),
    ).resolves.toHaveLength(1);
    await expect(
      countStudentsBySection(handle.db, accountant, [a]),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listSectionRoster(handle.db, accountant, a),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect((await countStudentsBySection(handle.db, teacher, [a])).get(a)).toBe(
      1,
    );
    expect(await listSectionRoster(handle.db, teacher, a)).toHaveLength(1);
  });
});

describe("placing, moving and removing", () => {
  it("places an enrollment, records who and why, and lists it", async () => {
    const { yearId, classId, a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    const placed = await placeEnrollmentInSection(handle.db, assistant, {
      enrollmentId,
      sectionId: a,
      reason: "  New admission  ",
    });
    expect(placed.change).toBe("placed");
    const [row] = await sql<Record<string, unknown>>(
      "select * from enrollment_placements where id = $1",
      [placed.id],
    );
    expect(row).toMatchObject({
      tenant_id: ids.alpha,
      enrollment_id: enrollmentId,
      academic_year_id: yearId,
      class_id: classId,
      section_id: a,
      placed_by_user_id: assistant.userId,
      reason: "New admission",
      ended_at: null,
    });
    const list = await listPlacementsForEnrollment(
      handle.db,
      teacher,
      enrollmentId,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      sectionId: a,
      current: true,
      sectionName: "A",
    });
  });

  it("is a no-op when the enrollment is already in that section", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    const first = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    const again = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    expect(again).toEqual({ change: "none", id: first.id });
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(1);
  });

  it("moves within a year by ending the old row and starting a new one, keeping the history", async () => {
    const { a, b } = await structure();
    const { enrollmentId } = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    const moved = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: b,
      reason: "Parent request",
    });
    expect(moved.change).toBe("moved");
    const rows = await sql<{
      section_id: string;
      ended_at: Date | null;
      ended_by_user_id: string | null;
      ended_reason: string | null;
    }>(
      "select section_id, ended_at, ended_by_user_id, ended_reason from enrollment_placements where enrollment_id = $1 order by placed_at, id",
      [enrollmentId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      section_id: a,
      ended_by_user_id: owner.userId,
      ended_reason: "Parent request",
    });
    expect(rows[0]!.ended_at).not.toBeNull();
    expect(rows[1]).toMatchObject({ section_id: b, ended_at: null });
    const history = await listPlacementsForEnrollment(
      handle.db,
      owner,
      enrollmentId,
    );
    expect(history.map((h) => [h.sectionName, h.current])).toEqual(
      expect.arrayContaining([
        ["A", false],
        ["B", true],
      ]),
    );
    expect(history.filter((h) => h.current)).toHaveLength(1);
  });

  it("keeps one current placement per year, and different years independently", async () => {
    const one = await structure();
    const two = await structure();
    const { enrollmentId } = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: one.a,
    });
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: two.a,
    });
    const current = await currentRows(enrollmentId);
    expect(current.map((r) => r.academic_year_id).sort()).toEqual(
      [one.yearId, two.yearId].sort(),
    );
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: one.b,
    });
    expect(await currentRows(enrollmentId)).toHaveLength(2);
  });

  it("removes a placement for a year with a required reason, and keeps the row", async () => {
    const { yearId, a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    await expect(
      removeEnrollmentPlacement(handle.db, owner, {
        enrollmentId,
        academicYearId: yearId,
        reason: "",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(
      await removeEnrollmentPlacement(handle.db, owner, {
        enrollmentId,
        academicYearId: yearId,
        reason: "Entered for the wrong child",
      }),
    ).toEqual({ change: "removed" });
    expect(await currentRows(enrollmentId)).toHaveLength(0);
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(1);
    expect(
      await removeEnrollmentPlacement(handle.db, owner, {
        enrollmentId,
        academicYearId: yearId,
        reason: "Nothing left to remove",
      }),
    ).toEqual({ change: "none" });
    // It can be placed again afterwards.
    expect(
      (
        await placeEnrollmentInSection(handle.db, owner, {
          enrollmentId,
          sectionId: a,
        })
      ).change,
    ).toBe("placed");
  });

  it("rejects a reason that is too short or holds control characters", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
        reason: "no",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
        reason: "bad\u0007reason",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(0);
  });

  it("an empty reason is the same as none", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    const placed = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
      reason: "   ",
    });
    const [row] = await sql<{ reason: string | null }>(
      "select reason from enrollment_placements where id = $1",
      [placed.id],
    );
    expect(row!.reason).toBeNull();
  });
});

describe("what may be placed where", () => {
  it("only school-style structure: a coaching enrollment cannot take a school section", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment(
      ids.pNorthCoaching,
      ids.north,
    );
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
      }),
    ).rejects.toBeInstanceOf(PlacementMismatchError);
    expect(await listPlaceableSections(handle.db, owner, enrollmentId)).toEqual(
      [],
    );
  });

  it("refuses a section at another branch's school than the enrollment's", async () => {
    const south = await structure(ids.pSouthSchool);
    const { enrollmentId } = await makeEnrollment(ids.pNorthSchool, ids.north);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: south.a,
      }),
    ).rejects.toBeInstanceOf(PlacementMismatchError);
  });

  it("refuses an enrollment that is withdrawn or completed, and works again once it is reopened", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    await setEnrollmentStatus(
      handle.db,
      owner,
      enrollmentId,
      "withdrawn",
      "Moved away",
    );
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
      }),
    ).rejects.toBeInstanceOf(EnrollmentNotActiveError);
    await setEnrollmentStatus(
      handle.db,
      owner,
      enrollmentId,
      "active",
      "Came back",
    );
    expect(
      (
        await placeEnrollmentInSection(handle.db, owner, {
          enrollmentId,
          sectionId: a,
        })
      ).change,
    ).toBe("placed");
  });

  it("refuses an archived section, class or year, and offers none of them in the list", async () => {
    const s = await structure();
    const { enrollmentId } = await makeEnrollment();
    await archiveSchoolSection(handle.db, owner, s.b);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: s.b,
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    const offered = (
      await listPlaceableSections(handle.db, owner, enrollmentId)
    ).map((x) => x.id);
    expect(offered).toContain(s.a);
    expect(offered).not.toContain(s.b);

    await archiveSchoolClass(handle.db, owner, s.classId);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: s.a,
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    expect(
      (await listPlaceableSections(handle.db, owner, enrollmentId)).map(
        (x) => x.id,
      ),
    ).not.toContain(s.a);

    const y = await structure();
    await archiveAcademicYear(handle.db, owner, y.yearId);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: y.a,
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(0);
  });

  it("archiving a class, section or year moves nobody", async () => {
    const s = await structure();
    const { enrollmentId } = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: s.a,
    });
    await archiveSchoolSection(handle.db, owner, s.a);
    await archiveSchoolClass(handle.db, owner, s.classId);
    await archiveAcademicYear(handle.db, owner, s.yearId);
    expect((await currentRows(enrollmentId)).map((r) => r.section_id)).toEqual([
      s.a,
    ]);
    const [member] = await listSectionRoster(handle.db, owner, s.a);
    expect(member?.enrollmentId).toBe(enrollmentId);
    // And the placement can still be removed or listed.
    expect(
      await listPlacementsForEnrollment(handle.db, owner, enrollmentId),
    ).toHaveLength(1);
    await restoreAcademicYear(handle.db, owner, s.yearId);
  });
});

describe("tenant and branch isolation", () => {
  it("gives the same not-found for another institute's ids as for ids that do not exist", async () => {
    const beta = await structure(ids.pBeta, ownerBeta);
    const { enrollmentId } = await makeEnrollment();
    const betaEnrollment = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    const { a } = await structure();
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: beta.a,
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: "00000000-0000-4000-8000-000000000000",
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId: betaEnrollment.enrollmentId,
        sectionId: a,
      }),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    await expect(
      listPlacementsForEnrollment(
        handle.db,
        owner,
        betaEnrollment.enrollmentId,
      ),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    await expect(
      removeEnrollmentPlacement(handle.db, owner, {
        enrollmentId: betaEnrollment.enrollmentId,
        academicYearId: beta.yearId,
        reason: "Probing another institute",
      }),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    expect(await listSectionRoster(handle.db, owner, beta.a)).toEqual([]);
    expect(
      (await countStudentsBySection(handle.db, owner, [beta.a])).size,
    ).toBe(0);
    expect(
      await count("enrollment_placements", "tenant_id = $1", [ids.beta]),
    ).toBe(0);
  });

  it("limits a branch-limited person to their own branch's enrollments, sections and rosters", async () => {
    const northStructure = await structure(ids.pNorthSchool);
    const southStructure = await structure(ids.pSouthSchool);
    const north = await makeEnrollment(ids.pNorthSchool, ids.north);
    const south = await makeEnrollment(ids.pSouthSchool, ids.south);
    expect(
      (
        await placeEnrollmentInSection(handle.db, assistantNorth, {
          enrollmentId: north.enrollmentId,
          sectionId: northStructure.a,
        })
      ).change,
    ).toBe("placed");
    await expect(
      placeEnrollmentInSection(handle.db, assistantNorth, {
        enrollmentId: south.enrollmentId,
        sectionId: southStructure.a,
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      placeEnrollmentInSection(handle.db, assistantNorth, {
        enrollmentId: south.enrollmentId,
        sectionId: northStructure.a,
      }),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    await expect(
      listPlacementsForEnrollment(
        handle.db,
        assistantNorth,
        south.enrollmentId,
      ),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    await expect(
      listPlaceableSections(handle.db, assistantNorth, south.enrollmentId),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: south.enrollmentId,
      sectionId: southStructure.a,
    });
    expect(
      await listSectionRoster(handle.db, assistantNorth, southStructure.a),
    ).toEqual([]);
    expect(
      (
        await countStudentsBySection(handle.db, assistantNorth, [
          southStructure.a,
        ])
      ).size,
    ).toBe(0);
    expect(
      (await countStudentsBySection(handle.db, owner, [southStructure.a])).get(
        southStructure.a,
      ),
    ).toBe(1);
    await expect(
      removeEnrollmentPlacement(handle.db, assistantNorth, {
        enrollmentId: south.enrollmentId,
        academicYearId: southStructure.yearId,
        reason: "Not my branch",
      }),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
  });
});

describe("rosters and counts", () => {
  it("lists active students by name and counts them; withdrawn students drop out but keep their history", async () => {
    const { a, b } = await structure();
    const one = await makeEnrollment();
    const two = await makeEnrollment();
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: one.enrollmentId,
      sectionId: a,
    });
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: two.enrollmentId,
      sectionId: a,
    });
    expect(
      (await countStudentsBySection(handle.db, owner, [a, b])).get(a),
    ).toBe(2);
    expect(
      (await countStudentsBySection(handle.db, owner, [a, b])).has(b),
    ).toBe(false);
    const roster = await listSectionRoster(handle.db, teacher, a);
    expect(roster.map((r) => r.fullName)).toEqual(
      [...roster.map((r) => r.fullName)].sort((x, y) => x.localeCompare(y)),
    );
    expect(roster).toHaveLength(2);
    await setEnrollmentStatus(
      handle.db,
      owner,
      one.enrollmentId,
      "withdrawn",
      "Left the school",
    );
    expect(await listSectionRoster(handle.db, owner, a)).toHaveLength(1);
    expect((await countStudentsBySection(handle.db, owner, [a])).get(a)).toBe(
      1,
    );
    expect(
      await listPlacementsForEnrollment(handle.db, owner, one.enrollmentId),
    ).toHaveLength(1);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: two.enrollmentId,
      sectionId: b,
    });
    expect(await listSectionRoster(handle.db, owner, a)).toEqual([]);
    expect(await listSectionRoster(handle.db, owner, "not-an-id")).toEqual([]);
  });
});

describe("the activity log", () => {
  it("records placed, moved and removed with ids only, never a name", async () => {
    const { yearId, a, b } = await structure();
    const { enrollmentId, studentId } = await makeEnrollment();
    const first = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    const second = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: b,
      reason: "Timetable clash",
    });
    await removeEnrollmentPlacement(handle.db, owner, {
      enrollmentId,
      academicYearId: yearId,
      reason: "Wrong child selected",
    });
    const rows = await sql<{
      action: string;
      resource_id: string;
      actor_user_id: string;
      reason: string | null;
      previous_values: unknown;
      new_values: unknown;
    }>(
      "select action, resource_id, actor_user_id, reason, previous_values, new_values from audit_logs where action like 'enrollment_placement.%' and resource_id = any($1) order by created_at, id",
      [[first.id, second.id]],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "enrollment_placement.placed",
      "enrollment_placement.moved",
      "enrollment_placement.removed",
    ]);
    expect(rows[1]!.previous_values).toEqual({ sectionId: a });
    expect(rows[1]!.reason).toBe("Timetable clash");
    for (const row of rows) expect(row.actor_user_id).toBe(owner.userId);
    const student = await sql<{ full_name: string }>(
      "select full_name from students where id = $1",
      [studentId],
    );
    expect(JSON.stringify(rows)).not.toContain(student[0]!.full_name);
  });
});

describe("two people at once", () => {
  it("never leaves two current placements in one year", async () => {
    const { a, b } = await structure();
    const { enrollmentId } = await makeEnrollment();
    const results = await Promise.all([
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
      }),
      placeEnrollmentInSection(handle.db, assistant, {
        enrollmentId,
        sectionId: b,
      }),
    ]);
    expect(results.map((r) => r.change).sort()).toEqual(["moved", "placed"]);
    expect(await currentRows(enrollmentId)).toHaveLength(1);
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(2);
  });

  it("a section archived at the same moment either refuses the placement or is archived afterwards, never half and half", async () => {
    const { a } = await structure();
    const { enrollmentId } = await makeEnrollment();
    const [placing, archiving] = await Promise.allSettled([
      placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: a,
      }),
      archiveSchoolSection(handle.db, owner, a),
    ]);
    expect(archiving.status).toBe("fulfilled");
    const rows = await currentRows(enrollmentId);
    if (placing.status === "fulfilled") {
      expect(rows).toHaveLength(1);
    } else {
      expect(placing.reason).toBeInstanceOf(ParentArchivedError);
      expect(rows).toHaveLength(0);
    }
    await restoreSchoolSection(handle.db, owner, a);
  });
});

describe("copying sections to another year", () => {
  it("copies active sections of active classes, once, and a second run changes nothing", async () => {
    const from = await structure();
    const to = await makeYear();
    const second = await makeSection(from.classId, from.yearId, "C");
    await archiveSchoolSection(handle.db, owner, second);
    const first = await copySectionsToYear(handle.db, owner, {
      fromYearId: from.yearId,
      toYearId: to,
    });
    expect(first).toEqual({ created: 2, existing: 0, unavailable: 0 });
    const names = await sql<{ name: string; class_id: string }>(
      "select name, class_id from school_sections where academic_year_id = $1 order by name",
      [to],
    );
    expect(names.map((n) => n.name)).toEqual(["A", "B"]);
    expect(names.every((n) => n.class_id === from.classId)).toBe(true);
    expect(
      await copySectionsToYear(handle.db, owner, {
        fromYearId: from.yearId,
        toYearId: to,
      }),
    ).toEqual({ created: 0, existing: 2, unavailable: 0 });
    expect(await count("school_sections", "academic_year_id = $1", [to])).toBe(
      2,
    );
    // The source year is untouched and nobody is placed by copying.
    expect(
      await count("school_sections", "academic_year_id = $1", [from.yearId]),
    ).toBe(3);
    expect(
      await count("enrollment_placements", "academic_year_id = $1", [to]),
    ).toBe(0);
  });

  it("skips archived classes and counts them, copies only the chosen program, and respects branch scope", async () => {
    const north = await structure(ids.pNorthSchool);
    const south = await structure(ids.pSouthSchool);
    // Put a south section into the north structure's year, so one year holds sections of both branches.
    const southClassInYear = await makeClass(ids.pSouthSchool);
    await makeSection(southClassInYear, north.yearId, "A");
    await archiveSchoolClass(handle.db, owner, north.classId);
    const to = await makeYear();
    const result = await copySectionsToYear(handle.db, owner, {
      fromYearId: north.yearId,
      toYearId: to,
    });
    expect(result).toEqual({ created: 1, existing: 0, unavailable: 2 });
    const toOnlySouth = await makeYear();
    expect(
      await copySectionsToYear(handle.db, owner, {
        fromYearId: south.yearId,
        toYearId: toOnlySouth,
        branchProgramId: ids.pNorthSchool,
      }),
    ).toEqual({ created: 0, existing: 0, unavailable: 0 });

    const limited = await makeYear();
    const mixedFrom = await makeYear();
    const northClass = await makeClass(ids.pNorthSchool);
    const southClass = await makeClass(ids.pSouthSchool);
    await makeSection(northClass, mixedFrom, "A");
    await makeSection(southClass, mixedFrom, "A");
    // A north-limited person copies the north section only; the south one is not theirs to touch.
    expect(
      await copySectionsToYear(handle.db, principalNorth, {
        fromYearId: mixedFrom,
        toYearId: limited,
      }),
    ).toEqual({ created: 1, existing: 0, unavailable: 0 });
    const copied = await sql<{ class_id: string }>(
      "select class_id from school_sections where academic_year_id = $1",
      [limited],
    );
    expect(copied.map((r) => r.class_id)).toEqual([northClass]);
  });

  it("needs academics.manage; refuses the same year, an archived target and another institute's year", async () => {
    const from = await structure();
    const to = await makeYear();
    await expect(
      copySectionsToYear(handle.db, assistant, {
        fromYearId: from.yearId,
        toYearId: to,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      copySectionsToYear(handle.db, owner, {
        fromYearId: from.yearId,
        toYearId: from.yearId,
      }),
    ).rejects.toBeInstanceOf(SameYearError);
    const archivedTarget = await makeYear();
    await archiveAcademicYear(handle.db, owner, archivedTarget);
    await expect(
      copySectionsToYear(handle.db, owner, {
        fromYearId: from.yearId,
        toYearId: archivedTarget,
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    const betaYear = await makeYear(ownerBeta);
    await expect(
      copySectionsToYear(handle.db, owner, {
        fromYearId: from.yearId,
        toYearId: betaYear,
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      copySectionsToYear(handle.db, owner, {
        fromYearId: betaYear,
        toYearId: to,
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    expect(await count("school_sections", "academic_year_id = $1", [to])).toBe(
      0,
    );
  });
});

describe("what the database refuses on its own", () => {
  async function placed() {
    const s = await structure();
    const { enrollmentId } = await makeEnrollment();
    const { id } = await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: s.a,
    });
    return { ...s, enrollmentId, placementId: id };
  }
  const insertPlacement = (
    tenant: string,
    enrollment: string,
    pair: string,
    branch: string,
    year: string,
    klass: string,
    section: string,
  ) =>
    handle.pool.query(
      `insert into enrollment_placements (tenant_id, enrollment_id, branch_program_id, branch_id, academic_year_id, class_id, section_id, placed_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, enrollment, pair, branch, year, klass, section, owner.userId],
    );

  it("refuses a second current placement in the same year", async () => {
    const p = await placed();
    await expect(
      insertPlacement(
        ids.alpha,
        p.enrollmentId,
        ids.pNorthSchool,
        ids.north,
        p.yearId,
        p.classId,
        p.b,
      ),
    ).rejects.toThrow(/enrollment_placements_one_current_key/);
  });

  it("refuses a class, section or enrollment that does not agree on pair, branch, class or year", async () => {
    const p = await placed();
    const other = await structure(ids.pSouthSchool);
    const fresh = await makeEnrollment();
    // South class for a north enrollment.
    await expect(
      insertPlacement(
        ids.alpha,
        fresh.enrollmentId,
        ids.pNorthSchool,
        ids.north,
        other.yearId,
        other.classId,
        other.a,
      ),
    ).rejects.toThrow(/enrollment_placements_class_fk/);
    // A section that belongs to a different class than the one stated.
    const otherClass = await makeClass();
    await expect(
      insertPlacement(
        ids.alpha,
        fresh.enrollmentId,
        ids.pNorthSchool,
        ids.north,
        p.yearId,
        otherClass,
        p.a,
      ),
    ).rejects.toThrow(/enrollment_placements_section_fk/);
    // A year that is not the section's year.
    const otherYear = await makeYear();
    await expect(
      insertPlacement(
        ids.alpha,
        fresh.enrollmentId,
        ids.pNorthSchool,
        ids.north,
        otherYear,
        p.classId,
        p.a,
      ),
    ).rejects.toThrow(/enrollment_placements_section_fk/);
    // Branch that is not the pair's branch.
    await expect(
      insertPlacement(
        ids.alpha,
        fresh.enrollmentId,
        ids.pNorthSchool,
        ids.south,
        p.yearId,
        p.classId,
        p.a,
      ),
    ).rejects.toThrow(/enrollment_placements_(enrollment|class)_fk/);
  });

  it("refuses records of two institutes", async () => {
    const p = await placed();
    const beta = await structure(ids.pBeta, ownerBeta);
    const betaEnrollment = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    await expect(
      insertPlacement(
        ids.alpha,
        betaEnrollment.enrollmentId,
        ids.pBeta,
        ids.betaBranch,
        beta.yearId,
        beta.classId,
        beta.a,
      ),
    ).rejects.toThrow(
      /enrollment_placements_(enrollment|class|section|academic_year)_fk|only an active enrollment/,
    );
    await expect(
      insertPlacement(
        ids.beta,
        betaEnrollment.enrollmentId,
        ids.pBeta,
        ids.betaBranch,
        p.yearId,
        p.classId,
        p.a,
      ),
    ).rejects.toThrow(/enrollment_placements_(class|section|academic_year)_fk/);
  });

  it("refuses to place an enrollment that is not active", async () => {
    const s = await structure();
    const { enrollmentId } = await makeEnrollment();
    await sql(
      "update student_enrollments set status = 'withdrawn' where id = $1",
      [enrollmentId],
    );
    await expect(
      insertPlacement(
        ids.alpha,
        enrollmentId,
        ids.pNorthSchool,
        ids.north,
        s.yearId,
        s.classId,
        s.a,
      ),
    ).rejects.toThrow(
      /enrollment_placements_enrollment_active|only an active enrollment/,
    );
  });

  it("refuses a placement that is created already ended", async () => {
    const s = await structure();
    const { enrollmentId } = await makeEnrollment();
    await rawFails(
      `insert into enrollment_placements (tenant_id, enrollment_id, branch_program_id, branch_id, academic_year_id, class_id, section_id, placed_by_user_id, ended_at, ended_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $8)`,
      [
        ids.alpha,
        enrollmentId,
        ids.pNorthSchool,
        ids.north,
        s.yearId,
        s.classId,
        s.a,
        owner.userId,
      ],
      /created as the current one/,
    );
    expect(
      await count("enrollment_placements", "enrollment_id = $1", [
        enrollmentId,
      ]),
    ).toBe(0);
  });

  it("refuses every edit except ending a current placement once, and refuses delete and truncate", async () => {
    const p = await placed();
    const other = await structure();
    await rawFails(
      "update enrollment_placements set section_id = $2 where id = $1",
      [p.placementId, other.a],
      /can only be ended once/,
    );
    await rawFails(
      "update enrollment_placements set reason = 'edited later' where id = $1",
      [p.placementId],
      /can only be ended once/,
    );
    await rawFails(
      "update enrollment_placements set ended_at = now() where id = $1",
      [p.placementId],
      /ended_consistent|can only be ended once/,
    );
    await sql(
      "update enrollment_placements set ended_at = now(), ended_by_user_id = $2, ended_reason = 'Ending it' where id = $1",
      [p.placementId, owner.userId],
    );
    await rawFails(
      "update enrollment_placements set ended_reason = 'Changed my mind' where id = $1",
      [p.placementId],
      /can only be ended once/,
    );
    await rawFails(
      "delete from enrollment_placements where id = $1",
      [p.placementId],
      /never deleted/,
    );
    await rawFails("truncate enrollment_placements", [], /never deleted/);
    expect(
      await count("enrollment_placements", "id = $1", [p.placementId]),
    ).toBe(1);
  });

  it("checks the reason lengths and the ended columns together", async () => {
    const p = await placed();
    await rawFails(
      "update enrollment_placements set ended_at = now(), ended_by_user_id = $2, ended_reason = 'x' where id = $1",
      [p.placementId, owner.userId],
      /enrollment_placements_reason_length/,
    );
    await rawFails(
      "update enrollment_placements set ended_at = now() - interval '5 days', ended_by_user_id = $2 where id = $1",
      [p.placementId, owner.userId],
      /enrollment_placements_ended_consistent/,
    );
  });
});

describe("the Students list (Phase 108)", () => {
  const list = (search: string, who = owner) =>
    listStudentRows(handle.db, who, { search });
  const link = (
    studentId: string,
    fullName: string,
    phone: string,
    isPrimaryContact: boolean,
  ) =>
    createGuardian(
      handle.db,
      owner,
      { fullName, phone },
      {
        studentId,
        details: {
          relationshipType: "mother",
          isPrimaryContact,
          mayReceiveMessages: false,
          permittedAccess: [],
        },
      },
    );
  /** One student, in a class at the north school and a batch at the north coaching, with two guardians. */
  async function listed(name: string, number: string, phones: string[]) {
    const { classId, yearId, a } = await structure();
    const { studentId, enrollmentId } = await makeEnrollment();
    await sql(
      "update students set full_name = $2, admission_number = $3 where id = $1",
      [studentId, name, number],
    );
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: a,
    });
    await link(studentId, `${name} Aunt`, phones[1]!, false);
    await link(studentId, `${name} Mother`, phones[0]!, true);
    const [c] = await sql<{ name: string }>(
      "select name from school_classes where id = $1",
      [classId],
    );
    return { studentId, enrollmentId, classId, yearId, group: `${c!.name} A` };
  }
  let one: Awaited<ReturnType<typeof listed>>;
  beforeAll(async () => {
    one = await listed("Listed Pupil", "LST/0042", [
      "+91 98111 22333",
      "070444 55666",
    ]);
  });

  it("shows the class, the admission number and the primary guardian", async () => {
    expect((await list("listed pupil")).items).toEqual([
      {
        id: one.studentId,
        fullName: "Listed Pupil",
        dateOfBirth: null,
        admissionNumber: "LST/0042",
        groups: [one.group],
        guardian: {
          fullName: "Listed Pupil Mother",
          phone: "+91 98111 22333",
        },
      },
    ]);
  });

  it("finds a student by admission number and by a guardian's phone, however it is typed", async () => {
    for (const search of [
      "lst/0042",
      "0042",
      "9811122333",
      "+91 98111-22333",
      "098111 22333",
      "22333",
    ])
      expect(
        (await list(search)).items.map((s) => s.id),
        search,
      ).toContain(one.studentId);
    // The guardian whose number was typed is the one shown.
    expect((await list("7044455666")).items[0]!.guardian!.fullName).toBe(
      "Listed Pupil Aunt",
    );
    expect((await list("333")).items).toEqual([]);
    expect((await list("%")).items).toEqual([]);
  });

  it("neither shows nor searches guardians for staff who may not see them", async () => {
    for (const who of [teacher, accountant, principalNorth, assistantNorth]) {
      const [row] = (await list("Listed Pupil", who)).items;
      expect(row!.guardian).toBeNull();
      expect((await list("9811122333", who)).items).toEqual([]);
    }
  });

  it("does not find a student by the phone of a revoked guardian", async () => {
    const two = await listed("Revoked Pupil", "LST/0043", [
      "98222 33444",
      "98222 33555",
    ]);
    await sql(
      "update student_guardians set access_status = 'revoked', revoked_at = now(), revoked_by_user_id = $2 where student_id = $1 and is_primary_contact",
      [two.studentId, owner.userId],
    );
    expect((await list("9822233444")).items).toEqual([]);
    expect((await list("Revoked Pupil")).items[0]!.guardian!.fullName).toBe(
      "Revoked Pupil Aunt",
    );
  });

  it("shows every current group, only this branch's to branch staff, and none once the enrollment has ended", async () => {
    const three = await listed("Two Places", "LST/0044", [
      "98333 44555",
      "98333 44666",
    ]);
    const south = await structure(ids.pSouthSchool);
    const [e] = await sql<{ id: string }>(
      "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5) returning id",
      [ids.alpha, three.studentId, ids.pSouthSchool, ids.south, owner.userId],
    );
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: e!.id,
      sectionId: south.b,
    });
    const course = await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "Listed Course",
    });
    const batch = await createBatch(handle.db, owner, {
      courseId: course.id,
      name: "Morning",
      slots: [{ weekday: 1, startsAt: "17:00", endsAt: "18:00" }],
    });
    const [ce] = await sql<{ id: string }>(
      "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5) returning id",
      [ids.alpha, three.studentId, ids.pNorthCoaching, ids.north, owner.userId],
    );
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: ce!.id,
      batchId: batch.id,
    });
    const all = (await list("Two Places")).items[0]!.groups;
    expect(all).toHaveLength(3);
    expect(all[2]).toBe("Listed Course – Morning");
    expect((await list("Two Places", assistantNorth)).items[0]!.groups).toEqual(
      [three.group, "Listed Course – Morning"],
    );
    await setEnrollmentStatus(
      handle.db,
      owner,
      three.enrollmentId,
      "withdrawn",
      "Left the school",
    );
    expect((await list("Two Places")).items[0]!.groups).not.toContain(
      three.group,
    );
  });

  it("shows this year's class when next year's is already set", async () => {
    const four = await listed("Next Year", "LST/0045", [
      "98444 55666",
      "98444 55777",
    ]);
    const [now] = await sql<{ id: string }>(
      "insert into academic_years (tenant_id, name, starts_on, ends_on) values ($1, 'Running year', current_date - 30, current_date + 300) returning id",
      [ids.alpha],
    );
    const section = await makeSection(four.classId, now!.id, "Now");
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: four.enrollmentId,
      sectionId: section,
    });
    expect((await list("Next Year")).items[0]!.groups).toEqual([
      four.group.replace(/A$/, "Now"),
    ]);
  });

  it("keeps institutes apart", async () => {
    for (const search of ["Listed Pupil", "LST/0042", "9811122333"])
      expect((await list(search, ownerBeta)).items).toEqual([]);
  });
});
