import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  AcademicYearOverlapError,
  AcademicsArchivedError,
  AcademicsNotFoundError,
  DuplicateNameError,
  NotSchoolProgramError,
  PairUnavailableError,
  ParentArchivedError,
  archiveAcademicYear,
  archiveSchoolClass,
  archiveSchoolSection,
  archiveSubject,
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  createSubject,
  getAcademicYear,
  getCurrentAcademicYear,
  getSchoolClass,
  getSchoolSection,
  getSubject,
  listAcademicYears,
  listSchoolClasses,
  listSchoolSections,
  listSubjects,
  listSubjectsForClass,
  setClassSubjects,
  renameSchoolSection,
  restoreAcademicYear,
  restoreSchoolClass,
  restoreSchoolSection,
  restoreSubject,
  suggestAcademicYear,
  updateAcademicYear,
  updateSchoolClass,
  updateSubject,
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
  archiveBranch,
  archiveProgram,
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { templateClause } from "./template-db";

/**
 * Phase 12 part A acceptance tests on a real, throwaway PostgreSQL database: academic years, classes, sections and
 * subjects, tenant and branch isolation, and what the database itself refuses (ADR-0011).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_acad_${process.pid}_${Date.now()}`;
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
let principalNorth: AccessContext; // academics.manage, limited to the north branch
let coordinatorNorth: AccessContext; // academics.read only, limited to north
let teacher: AccessContext;
let accountant: AccessContext; // no academics permission at all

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
const count = async (table: string, where = "true") =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from ${table} where ${where}`,
      )
    )[0]!.n,
  );

async function rawFails(text: string, params: unknown[], pattern: RegExp) {
  await expect(handle.pool.query(text, params)).rejects.toThrow(pattern);
}

let counter = 0;
const unique = (base: string) => `${base} ${++counter}`;
async function makeYear(ctx = owner, start = "2030-04-01", end = "2031-03-31") {
  return (
    await createAcademicYear(handle.db, ctx, {
      name: unique("Year"),
      startsOn: start,
      endsOn: end,
    })
  ).id;
}
async function makeClass(
  pair = ids.pNorthSchool,
  name = unique("Class"),
  ctx = owner,
) {
  return (
    await createSchoolClass(handle.db, ctx, { branchProgramId: pair, name })
  ).id;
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
  const principalNorthId = await member(
    ids.alpha,
    "principal-north@example.in",
    "principal",
  );
  const coordinatorId = await member(
    ids.alpha,
    "coordinator@example.in",
    "branch_coordinator",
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
    { tenantId: ids.alpha, userId: principalNorthId, branchIds: [ids.north] },
    script,
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.north] },
    script,
  );

  principal = await contextOf(principalId, ids.alpha);
  principalNorth = await contextOf(principalNorthId, ids.alpha);
  coordinatorNorth = await contextOf(coordinatorId, ids.alpha);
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
  it("is added to the owner and the templates by the migration's sync", () => {
    for (const key of ["academics.read", "academics.manage"] as const) {
      expect(owner.permissions.has(key)).toBe(true);
    }
    expect(principal.permissions.has("academics.manage")).toBe(true);
    expect(teacher.permissions.has("academics.read")).toBe(true);
    expect(teacher.permissions.has("academics.manage")).toBe(false);
    expect(accountant.permissions.has("academics.read")).toBe(false);
  });
  it("refuses reading without academics.read and writing without academics.manage", async () => {
    await expect(
      listAcademicYears(handle.db, accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listSchoolClasses(handle.db, accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listSchoolSections(handle.db, accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(listSubjects(handle.db, accountant)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    const year = {
      name: unique("Y"),
      startsOn: "2040-04-01",
      endsOn: "2041-03-31",
    };
    await expect(
      createAcademicYear(handle.db, teacher, year),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createSchoolClass(handle.db, teacher, {
        branchProgramId: ids.pNorthSchool,
        name: "Nope",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createSubject(handle.db, coordinatorNorth, {
        branchProgramId: ids.pNorthSchool,
        name: "Nope",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("academic years", () => {
  it("stores an April-to-March year and writes an audit row", async () => {
    const suggested = suggestAcademicYear(2031);
    const { id } = await createAcademicYear(handle.db, owner, suggested);
    const year = await getAcademicYear(handle.db, owner, id);
    expect(year).toMatchObject({
      name: "2031-32",
      startsOn: "2031-04-01",
      endsOn: "2032-03-31",
      archivedAt: null,
    });
    const audit = await sql<{
      actor_user_id: string;
      new_values: Record<string, unknown>;
    }>(
      "select actor_user_id, new_values from audit_logs where resource_id = $1 and action = 'academic_year.created'",
      [id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actor_user_id).toBe(owner.userId);
    expect(audit[0]!.new_values).toMatchObject({ name: "2031-32" });
  });
  it("refuses bad dates with a readable error and writes nothing", async () => {
    const before = await count("academic_years");
    for (const bad of [
      { startsOn: "2050-04-01", endsOn: "2050-03-31" },
      { startsOn: "2050-04-01", endsOn: "2052-04-01" },
      { startsOn: "2050-02-30", endsOn: "2051-03-31" },
    ]) {
      await expect(
        createAcademicYear(handle.db, owner, { name: unique("Bad"), ...bad }),
      ).rejects.toBeInstanceOf(ZodError);
    }
    expect(await count("academic_years")).toBe(before);
  });
  it("refuses overlapping years, but allows a year that starts the day after another ends", async () => {
    const first = await createAcademicYear(handle.db, owner, {
      name: "Overlap A",
      startsOn: "2060-04-01",
      endsOn: "2061-03-31",
    });
    await expect(
      createAcademicYear(handle.db, owner, {
        name: "Overlap B",
        startsOn: "2061-03-31",
        endsOn: "2062-03-30",
      }),
    ).rejects.toBeInstanceOf(AcademicYearOverlapError);
    await expect(
      createAcademicYear(handle.db, owner, {
        name: "Overlap C",
        startsOn: "2059-04-01",
        endsOn: "2060-04-01",
      }),
    ).rejects.toBeInstanceOf(AcademicYearOverlapError);
    const next = await createAcademicYear(handle.db, owner, {
      name: "Overlap D",
      startsOn: "2061-04-01",
      endsOn: "2062-03-31",
    });
    expect(next.id).not.toBe(first.id);
  });
  it("lets only one of two simultaneous overlapping saves win", async () => {
    const results = await Promise.allSettled([
      createAcademicYear(handle.db, owner, {
        name: "Race 1",
        startsOn: "2070-04-01",
        endsOn: "2071-03-31",
      }),
      createAcademicYear(handle.db, owner, {
        name: "Race 2",
        startsOn: "2070-09-01",
        endsOn: "2071-08-31",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find(
      (r) => r.status === "rejected",
    ) as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(AcademicYearOverlapError);
  });
  it("refuses a duplicate name ignoring case", async () => {
    await createAcademicYear(handle.db, owner, {
      name: "Same Name",
      startsOn: "2080-04-01",
      endsOn: "2081-03-31",
    });
    await expect(
      createAcademicYear(handle.db, owner, {
        name: "  same   NAME ",
        startsOn: "2085-04-01",
        endsOn: "2086-03-31",
      }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
  });
  it("updates, reports no change, and records only what changed", async () => {
    const id = await makeYear(owner, "2090-04-01", "2091-03-31");
    expect(
      await updateAcademicYear(handle.db, owner, id, {
        name: "Renamed 2090",
        startsOn: "2090-04-01",
        endsOn: "2091-03-31",
      }),
    ).toEqual({ change: "updated" });
    expect(
      await updateAcademicYear(handle.db, owner, id, {
        name: "Renamed 2090",
        startsOn: "2090-04-01",
        endsOn: "2091-03-31",
      }),
    ).toEqual({ change: "none" });
    const [audit] = await sql<{
      previous_values: Record<string, unknown>;
      new_values: Record<string, unknown>;
    }>(
      "select previous_values, new_values from audit_logs where resource_id = $1 and action = 'academic_year.updated'",
      [id],
    );
    expect(Object.keys(audit!.new_values)).toEqual(["name"]);
    expect(audit!.new_values.name).toBe("Renamed 2090");
  });
  it("archives and restores; an archived year cannot be edited, and restoring cannot recreate an overlap", async () => {
    const id = await makeYear(owner, "2100-04-01", "2101-03-31");
    expect(await archiveAcademicYear(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    expect(await archiveAcademicYear(handle.db, owner, id)).toEqual({
      change: "none",
    });
    expect(
      (await listAcademicYears(handle.db, owner)).some((y) => y.id === id),
    ).toBe(false);
    expect(
      (
        await listAcademicYears(handle.db, owner, { includeArchived: true })
      ).some((y) => y.id === id),
    ).toBe(true);
    await expect(
      updateAcademicYear(handle.db, owner, id, {
        name: "x",
        startsOn: "2100-04-01",
        endsOn: "2101-03-31",
      }),
    ).rejects.toBeInstanceOf(AcademicsArchivedError);
    // While archived, another year may take the dates; then the archived one cannot come back.
    await createAcademicYear(handle.db, owner, {
      name: unique("Took"),
      startsOn: "2100-06-01",
      endsOn: "2101-05-31",
    });
    await expect(
      restoreAcademicYear(handle.db, owner, id),
    ).rejects.toBeInstanceOf(AcademicYearOverlapError);
  });
  it("finds the current year in the institute's own time zone", async () => {
    const id = await createAcademicYear(handle.db, owner, {
      name: "Current Test",
      startsOn: "2110-04-01",
      endsOn: "2111-03-31",
    });
    const inside = await getCurrentAcademicYear(
      handle.db,
      owner,
      new Date("2110-09-01T00:00:00Z"),
    );
    expect(inside?.id).toBe(id.id);
    // 19:00 UTC on 31 March is already 1 April in India (the default time zone), so the new year has begun.
    const lastNight = await getCurrentAcademicYear(
      handle.db,
      owner,
      new Date("2111-03-31T19:00:00Z"),
    );
    expect(lastNight).toBeNull();
    const evening = await getCurrentAcademicYear(
      handle.db,
      owner,
      new Date("2111-03-31T17:00:00Z"),
    );
    expect(evening?.id).toBe(id.id);
    expect(
      await getCurrentAcademicYear(
        handle.db,
        owner,
        new Date("2105-01-01T00:00:00Z"),
      ),
    ).toBeNull();
  });
  it("keeps one institute's years from another", async () => {
    const id = await makeYear(owner, "2120-04-01", "2121-03-31");
    expect(await getAcademicYear(handle.db, ownerBeta, id)).toBeNull();
    expect(
      (await listAcademicYears(handle.db, ownerBeta)).some((y) => y.id === id),
    ).toBe(false);
    await expect(
      archiveAcademicYear(handle.db, ownerBeta, id),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      updateAcademicYear(handle.db, ownerBeta, id, {
        name: "Stolen",
        startsOn: "2120-04-01",
        endsOn: "2121-03-31",
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    // The same name and dates are fine in another institute.
    await createAcademicYear(handle.db, ownerBeta, {
      name: "2031-32",
      startsOn: "2031-04-01",
      endsOn: "2032-03-31",
    });
    expect(await getAcademicYear(handle.db, owner, "not-a-uuid")).toBeNull();
  });
  it("is shared by every branch, so a branch-limited person can read but not change years", async () => {
    expect(
      (await listAcademicYears(handle.db, principalNorth)).length,
    ).toBeGreaterThan(0);
    await expect(
      createAcademicYear(handle.db, principalNorth, {
        name: unique("Y"),
        startsOn: "2200-04-01",
        endsOn: "2201-03-31",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const id = await makeYear(owner, "2130-04-01", "2131-03-31");
    await expect(
      archiveAcademicYear(handle.db, principalNorth, id),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("school classes", () => {
  it("lets a second institute use different classes (1 to 12) with no code change", async () => {
    for (let n = 1; n <= 12; n++) {
      await createSchoolClass(handle.db, ownerBeta, {
        branchProgramId: ids.pBeta,
        name: `Std ${n}`,
      });
    }
    const classes = await listSchoolClasses(handle.db, ownerBeta);
    expect(classes.map((c) => c.name)).toEqual(
      Array.from({ length: 12 }, (_, i) => `Std ${i + 1}`),
    );
    expect(classes.map((c) => c.sortOrder)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    expect(
      await listSchoolClasses(handle.db, ownerBeta, {
        branchProgramId: ids.pNorthSchool,
      }),
    ).toEqual([]);
  });
  it("copies the branch from the pair and audits the creation", async () => {
    const id = await makeClass(ids.pNorthSchool);
    const klass = await getSchoolClass(handle.db, owner, id);
    expect(klass).toMatchObject({
      branchId: ids.north,
      branchProgramId: ids.pNorthSchool,
      branchName: "North",
      programName: "School",
    });
    expect(
      await count(
        "audit_logs",
        `resource_id = '${id}' and action = 'school_class.created'`,
      ),
    ).toBe(1);
  });
  it("refuses a coaching-style program, in the service and in the database", async () => {
    await expect(
      createSchoolClass(handle.db, owner, {
        branchProgramId: ids.pNorthCoaching,
        name: "Nope",
      }),
    ).rejects.toBeInstanceOf(NotSchoolProgramError);
    await rawFails(
      "insert into school_classes (tenant_id, branch_program_id, branch_id, name) values ($1, $2, $3, 'Raw')",
      [ids.alpha, ids.pNorthCoaching, ids.north],
      /school-style program/,
    );
  });
  it("refuses duplicate names ignoring case and spacing, but allows the same name in another pair", async () => {
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Dup Class",
    });
    await expect(
      createSchoolClass(handle.db, owner, {
        branchProgramId: ids.pNorthSchool,
        name: " dup   CLASS ",
      }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Dup Class",
    });
  });
  it("gives every refusal about a pair the same answer", async () => {
    await expect(
      createSchoolClass(handle.db, owner, {
        branchProgramId: ids.pBeta,
        name: "x",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
    await expect(
      createSchoolClass(handle.db, owner, {
        branchProgramId: "0b8f4a0e-6c1d-4f6e-9a54-1d2f3a4b5c6d",
        name: "x",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
    await expect(
      createSchoolClass(handle.db, principalNorth, {
        branchProgramId: ids.pSouthSchool,
        name: "x",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
  });
  it("sorts new classes last unless told otherwise, and renames with a recorded change", async () => {
    const a = await makeClass(ids.pSouthSchool, unique("Order"));
    const b = await makeClass(ids.pSouthSchool, unique("Order"));
    const [ra, rb] = await Promise.all([
      getSchoolClass(handle.db, owner, a),
      getSchoolClass(handle.db, owner, b),
    ]);
    expect(rb!.sortOrder).toBe(ra!.sortOrder + 1);
    expect(
      await updateSchoolClass(handle.db, owner, a, {
        name: "Renamed Order",
        sortOrder: 900,
      }),
    ).toEqual({ change: "updated" });
    expect(
      await updateSchoolClass(handle.db, owner, a, {
        name: "Renamed Order",
        sortOrder: 900,
      }),
    ).toEqual({ change: "none" });
    expect(
      await updateSchoolClass(handle.db, owner, a, { name: "Renamed Order" }),
    ).toEqual({ change: "none" }); // sort order kept
    await expect(
      updateSchoolClass(handle.db, owner, b, { name: "renamed order" }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
  });
  it("archives without cascading, hides it, and restores only while its pair is usable", async () => {
    const id = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2140-04-01", "2141-03-31");
    const section = (
      await createSchoolSection(handle.db, owner, {
        classId: id,
        academicYearId: year,
        name: "A",
      })
    ).id;
    expect(await archiveSchoolClass(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    expect(
      (await listSchoolClasses(handle.db, owner)).some((c) => c.id === id),
    ).toBe(false);
    expect(
      (
        await listSchoolClasses(handle.db, owner, { includeArchived: true })
      ).some((c) => c.id === id),
    ).toBe(true);
    // Archiving never cascades: the section is untouched (later phases must refuse it through its class).
    expect(
      (await getSchoolSection(handle.db, owner, section))!.archivedAt,
    ).toBeNull();
    await expect(
      updateSchoolClass(handle.db, owner, id, { name: "x" }),
    ).rejects.toBeInstanceOf(AcademicsArchivedError);
    await expect(
      createSchoolSection(handle.db, owner, {
        classId: id,
        academicYearId: year,
        name: "B",
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    expect(await restoreSchoolClass(handle.db, owner, id)).toEqual({
      change: "restored",
    });
  });
  it("cannot restore a class whose branch is archived", async () => {
    const branch = (
      await createBranch(handle.db, owner, {
        code: unique("tmp").replace(" ", "-"),
        name: "Temp",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: branch,
        programId: ids.school,
      })
    ).id;
    const id = await makeClass(pair);
    await archiveSchoolClass(handle.db, owner, id);
    await archiveBranch(handle.db, owner, branch);
    await expect(
      restoreSchoolClass(handle.db, owner, id),
    ).rejects.toBeInstanceOf(PairUnavailableError);
    await expect(
      createSchoolClass(handle.db, owner, {
        branchProgramId: pair,
        name: "New",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
  });
  it("shows a branch-limited person only their branches, and gives other branches' classes the not-found answer", async () => {
    const north = await makeClass(ids.pNorthSchool);
    const south = await makeClass(ids.pSouthSchool);
    const visible = (await listSchoolClasses(handle.db, principalNorth)).map(
      (c) => c.id,
    );
    expect(visible).toContain(north);
    expect(visible).not.toContain(south);
    expect(await getSchoolClass(handle.db, principalNorth, south)).toBeNull();
    expect(await getSchoolClass(handle.db, ownerBeta, north)).toBeNull();
    await expect(
      updateSchoolClass(handle.db, principalNorth, south, { name: "Hijack" }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      archiveSchoolClass(handle.db, ownerBeta, north),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    // Their own branch works.
    await makeClass(ids.pNorthSchool, unique("Mine"), principalNorth);
    expect(
      (await listSchoolClasses(handle.db, coordinatorNorth)).every(
        (c) => c.branchId === ids.north,
      ),
    ).toBe(true);
  });
  it("is protected by the database: matching branch, one institute, fixed identity", async () => {
    const id = await makeClass(ids.pNorthSchool);
    // The branch must be the pair's branch.
    await rawFails(
      "insert into school_classes (tenant_id, branch_program_id, branch_id, name) values ($1, $2, $3, 'Mismatch')",
      [ids.alpha, ids.pNorthSchool, ids.south],
      /school_classes_pair_branch_fk/,
    );
    // Another institute's pair.
    await rawFails(
      "insert into school_classes (tenant_id, branch_program_id, branch_id, name) values ($1, $2, $3, 'Foreign')",
      [ids.alpha, ids.pBeta, ids.betaBranch],
      /(school_classes_pair_branch_fk)|(school-style program)/,
    );
    await rawFails(
      "update school_classes set branch_program_id = $2, branch_id = $3 where id = $1",
      [id, ids.pSouthSchool, ids.south],
      /cannot be moved/,
    );
    await rawFails(
      "update school_classes set name = '   ' where id = $1",
      [id],
      /school_classes_name_valid/,
    );
    await rawFails(
      "update school_classes set sort_order = 5000 where id = $1",
      [id],
      /school_classes_sort_order_valid/,
    );
  });
});

describe("school sections", () => {
  it("adds sections per class and year, copying branch and pair from the class", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2150-04-01", "2151-03-31");
    const ids3 = [] as string[];
    for (const name of ["A", "B", "C"]) {
      ids3.push(
        (
          await createSchoolSection(handle.db, owner, {
            classId: klass,
            academicYearId: year,
            name,
          })
        ).id,
      );
    }
    const sections = await listSchoolSections(handle.db, owner, {
      classId: klass,
      academicYearId: year,
    });
    expect(sections.map((s) => s.name)).toEqual(["A", "B", "C"]);
    expect(sections[0]).toMatchObject({
      branchId: ids.north,
      branchProgramId: ids.pNorthSchool,
      academicYearId: year,
      classId: klass,
    });
    const [audit] = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where resource_id = $1 and action = 'school_section.created'",
      [ids3[0]],
    );
    expect(audit!.new_values).toMatchObject({
      classId: klass,
      academicYearId: year,
      name: "A",
    });
  });
  it("rejects duplicate names within a class and year, ignoring case, but not in another year or class", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const other = await makeClass(ids.pNorthSchool);
    const y1 = await makeYear(owner, "2160-04-01", "2161-03-31");
    const y2 = await makeYear(owner, "2161-04-01", "2162-03-31");
    await createSchoolSection(handle.db, owner, {
      classId: klass,
      academicYearId: y1,
      name: "Rose",
    });
    await expect(
      createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: y1,
        name: " ROSE ",
      }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
    await createSchoolSection(handle.db, owner, {
      classId: klass,
      academicYearId: y2,
      name: "Rose",
    });
    await createSchoolSection(handle.db, owner, {
      classId: other,
      academicYearId: y1,
      name: "Rose",
    });
  });
  it("lets only one of two simultaneous identical sections be created", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2170-04-01", "2171-03-31");
    const results = await Promise.allSettled([
      createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: year,
        name: "Z",
      }),
      createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: year,
        name: "z",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult)
        .reason,
    ).toBeInstanceOf(DuplicateNameError);
  });
  it("refuses a class or year from another institute with the not-found answer", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2180-04-01", "2181-03-31");
    const betaClass = (await listSchoolClasses(handle.db, ownerBeta))[0]!.id;
    const betaYear = (
      await createAcademicYear(handle.db, ownerBeta, {
        name: unique("BY"),
        startsOn: "2180-04-01",
        endsOn: "2181-03-31",
      })
    ).id;
    await expect(
      createSchoolSection(handle.db, owner, {
        classId: betaClass,
        academicYearId: year,
        name: "A",
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: betaYear,
        name: "A",
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
  });
  it("needs an unarchived class and year, and restores only under unarchived parents", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2190-04-01", "2191-03-31");
    const archivedYear = await makeYear(owner, "2192-04-01", "2193-03-31");
    await archiveAcademicYear(handle.db, owner, archivedYear);
    await expect(
      createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: archivedYear,
        name: "A",
      }),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    const section = (
      await createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: year,
        name: "A",
      })
    ).id;
    await archiveSchoolSection(handle.db, owner, section);
    await archiveSchoolClass(handle.db, owner, klass);
    await expect(
      restoreSchoolSection(handle.db, owner, section),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    await restoreSchoolClass(handle.db, owner, klass);
    await archiveAcademicYear(handle.db, owner, year);
    await expect(
      restoreSchoolSection(handle.db, owner, section),
    ).rejects.toBeInstanceOf(ParentArchivedError);
    await restoreAcademicYear(handle.db, owner, year);
    expect(await restoreSchoolSection(handle.db, owner, section)).toEqual({
      change: "restored",
    });
  });
  it("renames, reports no change, and refuses to edit an archived section", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2200-04-01", "2201-03-31");
    const a = (
      await createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: year,
        name: "A",
      })
    ).id;
    await createSchoolSection(handle.db, owner, {
      classId: klass,
      academicYearId: year,
      name: "B",
    });
    expect(
      await renameSchoolSection(handle.db, owner, a, { name: "Alpha" }),
    ).toEqual({ change: "updated" });
    expect(
      await renameSchoolSection(handle.db, owner, a, { name: "Alpha" }),
    ).toEqual({ change: "none" });
    await expect(
      renameSchoolSection(handle.db, owner, a, { name: "b" }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
    await archiveSchoolSection(handle.db, owner, a);
    await expect(
      renameSchoolSection(handle.db, owner, a, { name: "Again" }),
    ).rejects.toBeInstanceOf(AcademicsArchivedError);
  });
  it("keeps branch scope: a limited person sees and changes only their branches' sections", async () => {
    const year = await makeYear(owner, "2210-04-01", "2211-03-31");
    const north = await makeClass(ids.pNorthSchool);
    const south = await makeClass(ids.pSouthSchool);
    const sN = (
      await createSchoolSection(handle.db, owner, {
        classId: north,
        academicYearId: year,
        name: "A",
      })
    ).id;
    const sS = (
      await createSchoolSection(handle.db, owner, {
        classId: south,
        academicYearId: year,
        name: "A",
      })
    ).id;
    const seen = (
      await listSchoolSections(handle.db, principalNorth, {
        academicYearId: year,
      })
    ).map((s) => s.id);
    expect(seen).toEqual([sN]);
    expect(await getSchoolSection(handle.db, principalNorth, sS)).toBeNull();
    await expect(
      renameSchoolSection(handle.db, principalNorth, sS, { name: "Hijack" }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      createSchoolSection(handle.db, principalNorth, {
        classId: south,
        academicYearId: year,
        name: "Z",
      }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      archiveSchoolSection(handle.db, ownerBeta, sN),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    expect(await getSchoolSection(handle.db, ownerBeta, sN)).toBeNull();
    expect(
      await listSchoolSections(handle.db, ownerBeta, { academicYearId: year }),
    ).toEqual([]);
  });
  it("is protected by the database: matching class, pair, year and institute, fixed identity", async () => {
    const klass = await makeClass(ids.pNorthSchool);
    const year = await makeYear(owner, "2220-04-01", "2221-03-31");
    const betaYear = (
      await createAcademicYear(handle.db, ownerBeta, {
        name: unique("BY"),
        startsOn: "2220-04-01",
        endsOn: "2221-03-31",
      })
    ).id;
    const section = (
      await createSchoolSection(handle.db, owner, {
        classId: klass,
        academicYearId: year,
        name: "A",
      })
    ).id;
    // A section whose branch or pair disagrees with its class.
    await rawFails(
      "insert into school_sections (tenant_id, branch_program_id, branch_id, class_id, academic_year_id, name) values ($1, $2, $3, $4, $5, 'X')",
      [ids.alpha, ids.pSouthSchool, ids.south, klass, year],
      /school_sections_class_fk/,
    );
    // Another institute's year.
    await rawFails(
      "insert into school_sections (tenant_id, branch_program_id, branch_id, class_id, academic_year_id, name) values ($1, $2, $3, $4, $5, 'X')",
      [ids.alpha, ids.pNorthSchool, ids.north, klass, betaYear],
      /school_sections_academic_year_fk/,
    );
    const other = await makeYear(owner, "2222-04-01", "2223-03-31");
    await rawFails(
      "update school_sections set academic_year_id = $2 where id = $1",
      [section, other],
      /cannot be moved/,
    );
    await rawFails(
      "update school_sections set class_id = $2 where id = $1",
      [section, await makeClass(ids.pNorthSchool)],
      /cannot be moved/,
    );
    await rawFails(
      "update school_sections set name = '' where id = $1",
      [section],
      /school_sections_name_valid/,
    );
  });
});

describe("subjects", () => {
  it("lets any program have subjects, including coaching, and orders them", async () => {
    const school = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Maths",
    });
    const coaching = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "Maths",
    });
    expect(school.id).not.toBe(coaching.id);
    const second = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Hindi",
    });
    const [m, h] = await Promise.all([
      getSubject(handle.db, owner, school.id),
      getSubject(handle.db, owner, second.id),
    ]);
    expect(h!.sortOrder).toBe(m!.sortOrder + 1);
    expect(m).toMatchObject({ branchId: ids.north, programName: "School" });
  });
  it("refuses duplicates ignoring case within a pair, and renames with a recorded change", async () => {
    await expect(
      createSubject(handle.db, owner, {
        branchProgramId: ids.pNorthSchool,
        name: " maths ",
      }),
    ).rejects.toBeInstanceOf(DuplicateNameError);
    const { id } = await createSubject(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Art",
    });
    expect(
      await updateSubject(handle.db, owner, id, { name: "Fine Art" }),
    ).toEqual({ change: "updated" });
    expect(
      await updateSubject(handle.db, owner, id, { name: "Fine Art" }),
    ).toEqual({ change: "none" });
    expect(await count("audit_logs", `resource_id = '${id}'`)).toBe(2);
  });
  it("keeps institute and branch scope", async () => {
    const north = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: unique("Sci"),
    });
    const south = await createSubject(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: unique("Sci"),
    });
    const visible = (await listSubjects(handle.db, principalNorth)).map(
      (s) => s.id,
    );
    expect(visible).toContain(north.id);
    expect(visible).not.toContain(south.id);
    expect(await getSubject(handle.db, principalNorth, south.id)).toBeNull();
    expect(await getSubject(handle.db, ownerBeta, north.id)).toBeNull();
    await expect(
      updateSubject(handle.db, principalNorth, south.id, { name: "x" }),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      archiveSubject(handle.db, ownerBeta, north.id),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    await expect(
      createSubject(handle.db, ownerBeta, {
        branchProgramId: ids.pNorthSchool,
        name: "x",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
  });
  it("archives and restores; restoring needs a usable program", async () => {
    const { id } = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: unique("Phy"),
    });
    expect(await archiveSubject(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    expect(
      (await listSubjects(handle.db, owner)).some((s) => s.id === id),
    ).toBe(false);
    await expect(
      updateSubject(handle.db, owner, id, { name: "x" }),
    ).rejects.toBeInstanceOf(AcademicsArchivedError);
    expect(await restoreSubject(handle.db, owner, id)).toEqual({
      change: "restored",
    });
    await archiveSubject(handle.db, owner, id);
    const program = (
      await createProgram(handle.db, owner, {
        code: unique("tmp").replace(" ", "-"),
        name: "Tmp",
        academicModel: "coaching",
      })
    ).id;
    const branch = (
      await createBranch(handle.db, owner, {
        code: unique("tb").replace(" ", "-"),
        name: "Tmp B",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: branch,
        programId: program,
      })
    ).id;
    const other = (
      await createSubject(handle.db, owner, {
        branchProgramId: pair,
        name: "Gone",
      })
    ).id;
    await archiveSubject(handle.db, owner, other);
    await archiveProgram(handle.db, owner, program);
    await expect(
      restoreSubject(handle.db, owner, other),
    ).rejects.toBeInstanceOf(PairUnavailableError);
  });
  it("is protected by the database: matching branch and fixed identity", async () => {
    const { id } = await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: unique("Geo"),
    });
    await rawFails(
      "insert into subjects (tenant_id, branch_program_id, branch_id, name) values ($1, $2, $3, 'Bad')",
      [ids.alpha, ids.pNorthSchool, ids.south],
      /subjects_pair_branch_fk/,
    );
    await rawFails(
      "update subjects set branch_program_id = $2, branch_id = $3 where id = $1",
      [id, ids.pSouthSchool, ids.south],
      /cannot be moved/,
    );
  });
});

describe("audit trail", () => {
  it("records every kind of change with the actor and no personal data", async () => {
    const actions = (
      await sql<{ action: string }>(
        "select distinct action from audit_logs where tenant_id = $1 and (action like 'academic_year.%' or action like 'school_class.%' or action like 'school_section.%' or action like 'subject.%')",
        [ids.alpha],
      )
    ).map((r) => r.action);
    for (const expected of [
      "academic_year.created",
      "academic_year.updated",
      "academic_year.archived",
      "academic_year.restored",
      "school_class.created",
      "school_class.updated",
      "school_class.archived",
      "school_class.restored",
      "school_section.created",
      "school_section.updated",
      "school_section.archived",
      "school_section.restored",
      "subject.created",
      "subject.updated",
      "subject.archived",
      "subject.restored",
    ]) {
      expect(actions, expected).toContain(expected);
    }
    expect(
      await count(
        "audit_logs",
        "tenant_id = '" +
          ids.alpha +
          "' and action like 'school_%' and actor_user_id is null",
      ),
    ).toBe(0);
  });
});

describe("development seed", () => {
  it("seeds the structure once for school programs only, and never undoes an owner's edits", async () => {
    execFileSync("npx", ["tsx", "scripts/seed.ts"], {
      env: testEnv,
      stdio: "ignore",
    });
    const [dev] = await sql<{ id: string }>(
      "select id from tenants where slug = 'amit-coaching-hansi'",
    );
    const tenant = dev!.id;
    const n = (table: string, extra = "") =>
      count(table, `tenant_id = '${tenant}'${extra}`);
    expect(await n("academic_years")).toBe(1);
    expect(await n("school_classes")).toBe(10);
    expect(await n("school_sections")).toBe(30);
    // 5 school subjects, plus 4 dummy coaching subjects (Phase 13A).
    expect(await n("subjects")).toBe(9);
    expect(await n("coaching_courses")).toBe(2);
    expect(await n("coaching_batches")).toBe(3);
    expect(await n("coaching_course_subjects")).toBe(6);
    // Only the school-style program got any (the coaching program has no classes; the trigger would refuse them).
    expect(
      await count(
        "school_classes c join branch_programs bp on bp.id = c.branch_program_id join programs p on p.id = bp.program_id",
        `c.tenant_id = '${tenant}' and p.academic_model <> 'school'`,
      ),
    ).toBe(0);
    const [year] = await sql<{
      name: string;
      starts_on: string;
      ends_on: string;
    }>(
      "select name, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on from academic_years where tenant_id = $1",
      [tenant],
    );
    expect(year).toEqual({
      name: "2026-27",
      starts_on: "2026-04-01",
      ends_on: "2027-03-31",
    });

    // An owner edits things; seeding again must leave them alone and add nothing.
    await sql(
      "update school_classes set name = 'Grade One', archived_at = now() where tenant_id = $1 and name = 'Class 1'",
      [tenant],
    );
    await sql(
      "update academic_years set name = '2026-2027' where tenant_id = $1",
      [tenant],
    );
    await sql(
      "delete from school_sections where tenant_id = $1 and name = 'C'",
      [tenant],
    );
    execFileSync("npx", ["tsx", "scripts/seed.ts"], {
      env: testEnv,
      stdio: "ignore",
    });
    expect(await n("academic_years")).toBe(1);
    expect(await n("school_classes")).toBe(10);
    expect(await n("school_classes", " and name = 'Class 1'")).toBe(0);
    expect(await n("school_sections")).toBe(20);
    expect(await n("subjects")).toBe(9);
    expect(await n("coaching_courses")).toBe(2);
    expect(await n("coaching_batches")).toBe(3);
  });
});

describe("class subjects", () => {
  it("shows all subjects until a list is set, then only those, within one program", async () => {
    const classId = await makeClass();
    const make = async (pair = ids.pNorthSchool!) =>
      (
        await createSubject(handle.db, owner, {
          branchProgramId: pair,
          name: unique("Subject"),
        })
      ).id;
    const a = await make();
    const b = await make();
    const seen = async () =>
      (await listSubjectsForClass(handle.db, owner, classId)).map((x) => x.id);
    expect(await seen()).toEqual(expect.arrayContaining([a, b]));

    await setClassSubjects(handle.db, owner, classId, [a]);
    expect(await seen()).toEqual([a]);

    const otherClass = await makeClass();
    await archiveSubject(handle.db, owner, b);
    await expect(
      setClassSubjects(handle.db, owner, otherClass, [b]),
    ).rejects.toThrow(AcademicsNotFoundError);
    await expect(
      setClassSubjects(handle.db, ownerBeta, classId, []),
    ).rejects.toThrow(AcademicsNotFoundError);

    await setClassSubjects(handle.db, owner, classId, []);
    expect(await seen()).toContain(a);
  });
});
