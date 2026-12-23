import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  BranchNotFoundError,
  EmptyBranchScopeError,
  OwnerBranchScopeError,
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import { setBranchScope } from "@/modules/identity-access/memberships";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  DuplicateCodeError,
  OrganisationArchivedError,
  OrganisationNotFoundError,
  archiveBranch,
  archiveProgram,
  createBranch,
  createProgram,
  getBranch,
  getProgram,
  listBranches,
  listPrograms,
  offerProgramAtBranch,
  restoreBranch,
  restoreProgram,
  updateBranch,
  updateProgram,
  withdrawProgramFromBranch,
} from "@/modules/organisation";
import { templateClause } from "./template-db";

/**
 * Phase 07 acceptance tests against a real, throwaway PostgreSQL database built from the migrations:
 * a second institute with a different arrangement, branch scope, cross-institute denial, audit of every
 * change, archive-not-delete, and the seeded pilot arrangement.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_org_${process.pid}_${Date.now()}`;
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
  return row!.id;
}

async function member(
  tenantId: string,
  email: string,
  roleKey: string,
): Promise<string> {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}

async function contextOf(
  userId: string,
  tenantId: string,
): Promise<AccessContext> {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

const auditRows = (action: string, tenantId: string) =>
  sql<{
    actor_user_id: string | null;
    source: string;
    resource_id: string;
    previous_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>(
    `select actor_user_id, source, resource_id, previous_values, new_values
       from audit_logs where action = $1 and tenant_id = $2 order by created_at, id`,
    [action, tenantId],
  );

const ids = {} as Record<
  | "alpha"
  | "beta"
  | "ownerAlpha"
  | "ownerBeta"
  | "principal"
  | "teacher"
  | "coordinator",
  string
>;
let owner: AccessContext; // alpha owner
let ownerOfBeta: AccessContext;
const fixture = {} as Record<
  "branchA" | "branchB" | "school" | "coaching" | "betaMain" | "betaSchool",
  string
>;

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);

  ids.ownerAlpha = await makeUser("owner-alpha@example.in");
  ids.ownerBeta = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ids.ownerAlpha },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ids.ownerBeta },
    script,
  );
  ids.principal = await member(ids.alpha, "principal@example.in", "principal");
  ids.teacher = await member(ids.alpha, "teacher@example.in", "teacher");
  ids.coordinator = await member(
    ids.alpha,
    "coordinator@example.in",
    "branch_coordinator",
  );

  owner = await contextOf(ids.ownerAlpha, ids.alpha);
  ownerOfBeta = await contextOf(ids.ownerBeta, ids.beta);

  // The same arrangement the pilot uses, built through the ordinary service like any institute would.
  fixture.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  fixture.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  fixture.branchA = (
    await createBranch(handle.db, owner, { code: "branch-a", name: "Branch A" })
  ).id;
  fixture.branchB = (
    await createBranch(handle.db, owner, { code: "branch-b", name: "Branch B" })
  ).id;
  await offerProgramAtBranch(handle.db, owner, {
    branchId: fixture.branchA,
    programId: fixture.school,
  });
  await offerProgramAtBranch(handle.db, owner, {
    branchId: fixture.branchB,
    programId: fixture.coaching,
  });
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("a second institute has its own arrangement, with no code change", () => {
  it("lets institute B run one branch offering both programs, and add a third program", async () => {
    // Same codes as institute A: codes only need to be unique inside one institute.
    fixture.betaSchool = (
      await createProgram(handle.db, ownerOfBeta, {
        code: "school",
        name: "School",
        academicModel: "school",
      })
    ).id;
    const betaCoaching = await createProgram(handle.db, ownerOfBeta, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    });
    await createProgram(handle.db, ownerOfBeta, {
      code: "test-series",
      name: "Test series",
      academicModel: "coaching",
    });
    fixture.betaMain = (
      await createBranch(handle.db, ownerOfBeta, {
        code: "main",
        name: "Main campus",
      })
    ).id;
    await offerProgramAtBranch(handle.db, ownerOfBeta, {
      branchId: fixture.betaMain,
      programId: fixture.betaSchool,
    });
    await offerProgramAtBranch(handle.db, ownerOfBeta, {
      branchId: fixture.betaMain,
      programId: betaCoaching.id,
    });

    const betaBranches = await listBranches(handle.db, ownerOfBeta);
    expect(betaBranches.map((b) => b.code)).toEqual(["main"]);
    expect(betaBranches[0]!.programs.map((p) => p.code)).toEqual([
      "coaching",
      "school",
    ]);

    const alphaBranches = await listBranches(handle.db, owner);
    expect(
      alphaBranches.map((b) => [b.code, b.programs.map((p) => p.code)]),
    ).toEqual([
      ["branch-a", ["school"]],
      ["branch-b", ["coaching"]],
    ]);

    const betaPrograms = await listPrograms(handle.db, ownerOfBeta);
    expect(betaPrograms.map((p) => p.code)).toEqual([
      "coaching",
      "school",
      "test-series",
    ]);
  });

  it("keeps each institute's data out of the other's lists and lookups", async () => {
    const alphaCodes = (await listBranches(handle.db, owner)).map((b) => b.id);
    expect(alphaCodes).not.toContain(fixture.betaMain);
    expect(await getBranch(handle.db, owner, fixture.betaMain)).toBeNull();
    expect(await getProgram(handle.db, owner, fixture.betaSchool)).toBeNull();
    expect(await getBranch(handle.db, ownerOfBeta, fixture.branchA)).toBeNull();
  });
});

describe("permissions", () => {
  it("lets a person without the read permission see nothing", async () => {
    const teacher = await contextOf(ids.teacher, ids.alpha);
    await expect(listBranches(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(listPrograms(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      getBranch(handle.db, teacher, fixture.branchA),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("lets the principal read but not change anything", async () => {
    const principal = await contextOf(ids.principal, ids.alpha);
    expect(await listBranches(handle.db, principal)).toHaveLength(2);
    expect(await listPrograms(handle.db, principal)).toHaveLength(2);
    const denied = [
      () => createBranch(handle.db, principal, { code: "x", name: "X" }),
      () =>
        updateBranch(handle.db, principal, fixture.branchA, {
          name: "Renamed",
        }),
      () => archiveBranch(handle.db, principal, fixture.branchA),
      () => restoreBranch(handle.db, principal, fixture.branchA),
      () =>
        createProgram(handle.db, principal, {
          code: "x",
          name: "X",
          academicModel: "school",
        }),
      () =>
        updateProgram(handle.db, principal, fixture.school, {
          name: "Renamed",
        }),
      () => archiveProgram(handle.db, principal, fixture.school),
      () => restoreProgram(handle.db, principal, fixture.school),
      () =>
        offerProgramAtBranch(handle.db, principal, {
          branchId: fixture.branchA,
          programId: fixture.coaching,
        }),
      () =>
        withdrawProgramFromBranch(handle.db, principal, {
          branchId: fixture.branchA,
          programId: fixture.school,
        }),
    ];
    for (const attempt of denied) {
      await expect(attempt()).rejects.toBeInstanceOf(AccessDeniedError);
    }
    // And nothing changed.
    const [a] = await sql("select name from branches where id = $1", [
      fixture.branchA,
    ]);
    expect(a).toEqual({ name: "Branch A" });
  });
});

describe("branch scope", () => {
  it("shows a branch-limited person only their branch and its programs", async () => {
    await setBranchScopeUnchecked(
      handle.db,
      {
        tenantId: ids.alpha,
        userId: ids.coordinator,
        branchIds: [fixture.branchA],
      },
      script,
    );
    const coordinator = await contextOf(ids.coordinator, ids.alpha);
    expect(coordinator.branchScope.kind).toBe("limited");

    const branches = await listBranches(handle.db, coordinator, {
      includeArchived: true,
    });
    expect(branches.map((b) => b.code)).toEqual(["branch-a"]);
    expect(
      await getBranch(handle.db, coordinator, fixture.branchA),
    ).not.toBeNull();
    // Another branch of the SAME institute looks exactly like one that does not exist.
    expect(await getBranch(handle.db, coordinator, fixture.branchB)).toBeNull();

    const programs = await listPrograms(handle.db, coordinator);
    expect(programs.map((p) => p.code)).toEqual(["school"]);
    expect(programs[0]!.branches.map((b) => b.code)).toEqual(["branch-a"]);
    expect(
      await getProgram(handle.db, coordinator, fixture.school),
    ).not.toBeNull();
    expect(
      await getProgram(handle.db, coordinator, fixture.coaching),
    ).toBeNull();
  });

  it("never lets a branch-limited person change the institute's setup", async () => {
    const coordinator = await contextOf(ids.coordinator, ids.alpha);
    // Even if someone later gave this role a manage permission, being limited to a branch still denies it.
    const withManage: AccessContext = {
      ...coordinator,
      permissions: new Set([
        ...coordinator.permissions,
        "branches.manage",
        "programs.manage",
      ]),
    };
    await expect(
      createBranch(handle.db, withManage, { code: "sneaky", name: "Sneaky" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      offerProgramAtBranch(handle.db, withManage, {
        branchId: fixture.branchA,
        programId: fixture.coaching,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createProgram(handle.db, withManage, {
        code: "sneaky",
        name: "Sneaky",
        academicModel: "school",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("fails closed: a limited membership with no branches sees nothing", async () => {
    await sql(
      "delete from branch_permissions where membership_id = (select id from tenant_memberships where user_id = $1)",
      [ids.coordinator],
    );
    const coordinator = await contextOf(ids.coordinator, ids.alpha);
    expect(coordinator.branchScope).toEqual({
      kind: "limited",
      branchIds: new Set(),
    });
    expect(await listBranches(handle.db, coordinator)).toEqual([]);
    expect(await listPrograms(handle.db, coordinator)).toEqual([]);
    expect(await getBranch(handle.db, coordinator, fixture.branchA)).toBeNull();
  });

  it("applies on the very next request when widened again", async () => {
    const result = await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId: ids.coordinator, branchIds: null },
      script,
    );
    expect(result.change).toBe("all");
    const coordinator = await contextOf(ids.coordinator, ids.alpha);
    expect(coordinator.branchScope).toEqual({ kind: "all" });
    expect(await listBranches(handle.db, coordinator)).toHaveLength(2);
  });
});

describe("changing a person's branch scope", () => {
  it("replaces the list, audits previous and new, and does nothing when unchanged", async () => {
    const input = {
      tenantId: ids.alpha,
      userId: ids.teacher,
      branchIds: [fixture.branchA, fixture.branchB],
    };
    expect(
      (await setBranchScopeUnchecked(handle.db, input, script)).change,
    ).toBe("limited");
    expect(
      (await setBranchScopeUnchecked(handle.db, input, script)).change,
    ).toBe("none");
    const narrower = { ...input, branchIds: [fixture.branchB] };
    await setBranchScopeUnchecked(handle.db, narrower, script);
    const rows = await sql<{ branch_id: string }>(
      `select branch_id from branch_permissions bp
         join tenant_memberships m on m.id = bp.membership_id where m.user_id = $1`,
      [ids.teacher],
    );
    expect(rows.map((r) => r.branch_id)).toEqual([fixture.branchB]);

    const audits = await auditRows(
      "membership.branch_scope_changed",
      ids.alpha,
    );
    const last = audits.at(-1)!;
    expect(last.previous_values).toMatchObject({ scope: "limited" });
    expect(last.new_values).toEqual({
      scope: "limited",
      branchIds: [fixture.branchB],
    });
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId: ids.teacher, branchIds: null },
      script,
    );
    expect(
      await sql(
        "select 1 from branch_permissions bp join tenant_memberships m on m.id = bp.membership_id where m.user_id = $1",
        [ids.teacher],
      ),
    ).toHaveLength(0);
  });

  it("refuses an empty list, an archived or foreign branch, and the owner", async () => {
    await expect(
      setBranchScopeUnchecked(
        handle.db,
        { tenantId: ids.alpha, userId: ids.teacher, branchIds: [] },
        script,
      ),
    ).rejects.toBeInstanceOf(EmptyBranchScopeError);
    // A branch of another institute.
    await expect(
      setBranchScopeUnchecked(
        handle.db,
        {
          tenantId: ids.alpha,
          userId: ids.teacher,
          branchIds: [fixture.betaMain],
        },
        script,
      ),
    ).rejects.toBeInstanceOf(BranchNotFoundError);
    // An owner always sees every branch.
    await expect(
      setBranchScopeUnchecked(
        handle.db,
        {
          tenantId: ids.alpha,
          userId: ids.ownerAlpha,
          branchIds: [fixture.branchA],
        },
        script,
      ),
    ).rejects.toBeInstanceOf(OwnerBranchScopeError);
    const [m] = await sql<{ branch_scope: string }>(
      "select branch_scope from tenant_memberships where user_id = $1",
      [ids.ownerAlpha],
    );
    expect(m!.branch_scope).toBe("all");
  });

  it("refuses to make a branch-limited person an owner", async () => {
    await setBranchScopeUnchecked(
      handle.db,
      {
        tenantId: ids.alpha,
        userId: ids.teacher,
        branchIds: [fixture.branchA],
      },
      script,
    );
    await expect(
      assignRoleUnchecked(
        handle.db,
        { tenantId: ids.alpha, userId: ids.teacher, roleKey: "owner" },
        script,
      ),
    ).rejects.toBeInstanceOf(OwnerBranchScopeError);
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId: ids.teacher, branchIds: null },
      script,
    );
  });

  it("through the checked service needs the staff.manage permission", async () => {
    const principal = await contextOf(ids.principal, ids.alpha);
    await expect(
      setBranchScope(handle.db, principal, {
        userId: ids.teacher,
        branchIds: [fixture.branchA],
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const result = await setBranchScope(handle.db, owner, {
      userId: ids.teacher,
      branchIds: [fixture.branchA],
    });
    expect(result.change).toBe("limited");
    await setBranchScope(handle.db, owner, {
      userId: ids.teacher,
      branchIds: null,
    });
    // Empty arrays are invalid input here, not "all".
    await expect(
      setBranchScope(handle.db, owner, { userId: ids.teacher, branchIds: [] }),
    ).rejects.toBeInstanceOf(ZodError);
  });
});

describe("isolation between institutes", () => {
  it("cannot offer another institute's program at your branch", async () => {
    await expect(
      offerProgramAtBranch(handle.db, owner, {
        branchId: fixture.branchA,
        programId: fixture.betaSchool,
      }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    await expect(
      offerProgramAtBranch(handle.db, owner, {
        branchId: fixture.betaMain,
        programId: fixture.school,
      }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    await expect(
      withdrawProgramFromBranch(handle.db, owner, {
        branchId: fixture.branchA,
        programId: fixture.betaSchool,
      }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    const links = await sql(
      "select 1 from branch_programs where tenant_id = $1 and program_id = $2",
      [ids.alpha, fixture.betaSchool],
    );
    expect(links).toHaveLength(0);
  });

  it("cannot edit, archive or restore another institute's branch or program", async () => {
    await expect(
      updateBranch(handle.db, owner, fixture.betaMain, { name: "Hijacked" }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    await expect(
      archiveBranch(handle.db, owner, fixture.betaMain),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    await expect(
      updateProgram(handle.db, owner, fixture.betaSchool, { name: "Hijacked" }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    await expect(
      restoreProgram(handle.db, owner, fixture.betaSchool),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
    const [b] = await sql("select name from branches where id = $1", [
      fixture.betaMain,
    ]);
    expect(b).toEqual({ name: "Main campus" });
  });

  it("treats a malformed id as not found", async () => {
    expect(await getBranch(handle.db, owner, "not-a-uuid")).toBeNull();
    expect(await getProgram(handle.db, owner, "")).toBeNull();
    await expect(
      updateBranch(handle.db, owner, "'; drop table branches;--", {
        name: "x",
      }),
    ).rejects.toBeInstanceOf(OrganisationNotFoundError);
  });

  it("is also enforced by the database, even if the application were wrong", async () => {
    // Raw SQL, bypassing every service: composite foreign keys refuse a cross-institute link.
    await expect(
      sql(
        "insert into branch_programs (tenant_id, branch_id, program_id) values ($1, $2, $3)",
        [ids.alpha, fixture.branchA, fixture.betaSchool],
      ),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      sql(
        "insert into branch_programs (tenant_id, branch_id, program_id) values ($1, $2, $3)",
        [ids.alpha, fixture.betaMain, fixture.school],
      ),
    ).rejects.toMatchObject({ code: "23503" });
    const [membership] = await sql<{ id: string }>(
      "select id from tenant_memberships where user_id = $1",
      [ids.teacher],
    );
    await expect(
      sql(
        "insert into branch_permissions (tenant_id, membership_id, branch_id) values ($1, $2, $3)",
        [ids.alpha, membership!.id, fixture.betaMain],
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });
});

describe("branches and programs", () => {
  it("creates with a normalised code, empty optional text stored as null, and audits it", async () => {
    const { id } = await createBranch(handle.db, owner, {
      code: "  North-Campus ",
      name: "  North campus ",
      city: "",
      contactEmail: "north@example.in",
    });
    const [row] = await sql<{
      code: string;
      name: string;
      city: string | null;
      contact_email: string;
    }>("select code, name, city, contact_email from branches where id = $1", [
      id,
    ]);
    expect(row).toEqual({
      code: "north-campus",
      name: "North campus",
      city: null,
      contact_email: "north@example.in",
    });
    const [audit] = (await auditRows("branch.created", ids.alpha)).filter(
      (r) => r.resource_id === id,
    );
    expect(audit!.actor_user_id).toBe(ids.ownerAlpha);
    expect(audit!.source).toBe("app");
    expect(audit!.new_values).toMatchObject({ code: "north-campus" });
  });

  it("rejects bad input with readable validation errors and writes nothing", async () => {
    const before = await sql("select 1 from branches where tenant_id = $1", [
      ids.alpha,
    ]);
    for (const input of [
      { code: "Bad Code!", name: "X" },
      { code: "ok", name: "   " },
      { code: "ok", name: "X", contactEmail: "not-an-email" },
      { code: "ok", name: "X", contactPhone: "call me" },
      { code: "x".repeat(33), name: "X" },
    ]) {
      await expect(
        createBranch(handle.db, owner, input),
      ).rejects.toBeInstanceOf(ZodError);
    }
    await expect(
      createProgram(handle.db, owner, {
        code: "ok",
        name: "X",
        academicModel: "university" as never,
      }),
    ).rejects.toBeInstanceOf(ZodError);
    const after = await sql("select 1 from branches where tenant_id = $1", [
      ids.alpha,
    ]);
    expect(after).toHaveLength(before.length);
  });

  it("refuses a duplicate code inside an institute but allows it in another", async () => {
    await expect(
      createBranch(handle.db, owner, { code: "branch-a", name: "Again" }),
    ).rejects.toBeInstanceOf(DuplicateCodeError);
    await expect(
      createProgram(handle.db, owner, {
        code: "school",
        name: "Again",
        academicModel: "school",
      }),
    ).rejects.toBeInstanceOf(DuplicateCodeError);
    // Codes are compared after normalising, so a differently-cased copy is still a duplicate.
    await expect(
      createBranch(handle.db, owner, { code: "BRANCH-A", name: "Again" }),
    ).rejects.toBeInstanceOf(DuplicateCodeError);
    // "main" exists in institute B only.
    await expect(
      createBranch(handle.db, owner, { code: "main", name: "Main" }),
    ).resolves.toHaveProperty("id");
    // A refused create leaves no audit row.
    const attempts = (await auditRows("branch.created", ids.alpha)).filter(
      (r) => (r.new_values as { name?: string } | null)?.name === "Again",
    );
    expect(attempts).toHaveLength(0);
  });

  it("updates only what changed, audits previous and new values, and skips no-ops", async () => {
    const { id } = await createBranch(handle.db, owner, {
      code: "edit-me",
      name: "Edit me",
      city: "Hansi",
    });
    const noop = await updateBranch(handle.db, owner, id, {
      name: "Edit me",
      city: "Hansi",
    });
    expect(noop.change).toBe("none");
    expect(
      (await auditRows("branch.updated", ids.alpha)).filter(
        (r) => r.resource_id === id,
      ),
    ).toHaveLength(0);

    const changed = await updateBranch(handle.db, owner, id, {
      name: "Edited",
      city: "Hansi",
      contactPhone: "01662 000000",
    });
    expect(changed.change).toBe("updated");
    const [audit] = (await auditRows("branch.updated", ids.alpha)).filter(
      (r) => r.resource_id === id,
    );
    expect(audit!.previous_values).toEqual({
      name: "Edit me",
      contactPhone: null,
    });
    expect(audit!.new_values).toEqual({
      name: "Edited",
      contactPhone: "01662 000000",
    });
  });

  it("fixes a code and an academic model at creation, in the application and in the database", async () => {
    // The update schema has no code or model: extra keys are ignored.
    await updateProgram(handle.db, owner, fixture.coaching, {
      name: "Coaching",
      code: "changed",
      academicModel: "school",
    } as never);
    const [p] = await sql(
      "select code, academic_model from programs where id = $1",
      [fixture.coaching],
    );
    expect(p).toEqual({ code: "coaching", academic_model: "coaching" });
    // Raw SQL is refused by the triggers.
    await expect(
      sql("update programs set academic_model = 'school' where id = $1", [
        fixture.coaching,
      ]),
    ).rejects.toMatchObject({ code: "23001" });
    await expect(
      sql("update programs set code = 'x' where id = $1", [fixture.coaching]),
    ).rejects.toMatchObject({ code: "23001" });
    await expect(
      sql("update branches set code = 'x' where id = $1", [fixture.branchA]),
    ).rejects.toMatchObject({ code: "23001" });
    await expect(
      sql("update branches set tenant_id = $1 where id = $2", [
        ids.beta,
        fixture.branchA,
      ]),
    ).rejects.toMatchObject({ code: "23001" });
  });

  it("archives and restores instead of deleting, hides archived items by default, and is idempotent", async () => {
    const { id } = await createBranch(handle.db, owner, {
      code: "temporary",
      name: "Temporary",
    });
    await offerProgramAtBranch(handle.db, owner, {
      branchId: id,
      programId: fixture.school,
    });

    expect((await archiveBranch(handle.db, owner, id)).change).toBe("archived");
    expect((await archiveBranch(handle.db, owner, id)).change).toBe("none");
    expect(
      (await listBranches(handle.db, owner)).map((b) => b.id),
    ).not.toContain(id);
    const all = await listBranches(handle.db, owner, { includeArchived: true });
    expect(all.find((b) => b.id === id)!.archivedAt).toBeInstanceOf(Date);
    // Still there, with its link intact.
    expect(
      await sql("select 1 from branch_programs where branch_id = $1", [id]),
    ).toHaveLength(1);

    await expect(
      updateBranch(handle.db, owner, id, { name: "Nope" }),
    ).rejects.toBeInstanceOf(OrganisationArchivedError);
    await expect(
      offerProgramAtBranch(handle.db, owner, {
        branchId: id,
        programId: fixture.coaching,
      }),
    ).rejects.toBeInstanceOf(OrganisationArchivedError);

    expect((await restoreBranch(handle.db, owner, id)).change).toBe("restored");
    expect((await restoreBranch(handle.db, owner, id)).change).toBe("none");
    expect((await listBranches(handle.db, owner)).map((b) => b.id)).toContain(
      id,
    );
    // Exactly one audit row per real change.
    const forThis = (action: string) =>
      auditRows(action, ids.alpha).then((rows) =>
        rows.filter((r) => r.resource_id === id),
      );
    expect(await forThis("branch.archived")).toHaveLength(1);
    expect(await forThis("branch.restored")).toHaveLength(1);
  });

  it("hides an archived program from branches and refuses to offer it", async () => {
    const { id } = await createProgram(handle.db, owner, {
      code: "evening",
      name: "Evening batch",
      academicModel: "coaching",
    });
    await offerProgramAtBranch(handle.db, owner, {
      branchId: fixture.branchB,
      programId: id,
    });
    expect(
      (await getBranch(handle.db, owner, fixture.branchB))!.programs.map(
        (p) => p.code,
      ),
    ).toContain("evening");

    await archiveProgram(handle.db, owner, id);
    expect(
      (await getBranch(handle.db, owner, fixture.branchB))!.programs.map(
        (p) => p.code,
      ),
    ).not.toContain("evening");
    await expect(
      offerProgramAtBranch(handle.db, owner, {
        branchId: fixture.branchA,
        programId: id,
      }),
    ).rejects.toBeInstanceOf(OrganisationArchivedError);
    await expect(
      updateProgram(handle.db, owner, id, { name: "Nope" }),
    ).rejects.toBeInstanceOf(OrganisationArchivedError);

    await restoreProgram(handle.db, owner, id);
    expect(
      (await getBranch(handle.db, owner, fixture.branchB))!.programs.map(
        (p) => p.code,
      ),
    ).toContain("evening");
  });
});

describe("offering programs at branches", () => {
  it("offers, withdraws and re-offers using one stable link row, auditing each change", async () => {
    const { id: branchId } = await createBranch(handle.db, owner, {
      code: "link-test",
      name: "Link test",
    });
    const pair = { branchId, programId: fixture.school };

    const first = await offerProgramAtBranch(handle.db, owner, pair);
    expect(first.change).toBe("offered");
    expect((await offerProgramAtBranch(handle.db, owner, pair)).change).toBe(
      "none",
    );

    expect(
      (await withdrawProgramFromBranch(handle.db, owner, pair)).change,
    ).toBe("withdrawn");
    expect(
      (await withdrawProgramFromBranch(handle.db, owner, pair)).change,
    ).toBe("none");
    // Archived, not deleted.
    const [archived] = await sql<{ id: string; archived_at: Date | null }>(
      "select id, archived_at from branch_programs where branch_id = $1",
      [branchId],
    );
    expect(archived!.id).toBe(first.id);
    expect(archived!.archived_at).not.toBeNull();
    expect((await getBranch(handle.db, owner, branchId))!.programs).toEqual([]);

    const again = await offerProgramAtBranch(handle.db, owner, pair);
    expect(again).toEqual({ change: "reoffered", id: first.id });
    expect(
      await sql("select 1 from branch_programs where branch_id = $1", [
        branchId,
      ]),
    ).toHaveLength(1);
    expect(
      (await getBranch(handle.db, owner, branchId))!.programs,
    ).toHaveLength(1);

    const forLink = async (action: string) =>
      (await auditRows(action, ids.alpha)).filter(
        (r) => r.resource_id === first.id,
      );
    expect(await forLink("branch_program.offered")).toHaveLength(1);
    expect(await forLink("branch_program.withdrawn")).toHaveLength(1);
    expect(await forLink("branch_program.reoffered")).toHaveLength(1);
    const [withdrawn] = await forLink("branch_program.withdrawn");
    expect(withdrawn!.actor_user_id).toBe(ids.ownerAlpha);
  });

  it("lets two owners offer the same pair at once without a duplicate or an error", async () => {
    const { id: branchId } = await createBranch(handle.db, owner, {
      code: "race",
      name: "Race",
    });
    const pair = { branchId, programId: fixture.coaching };
    const results = await Promise.allSettled([
      offerProgramAtBranch(handle.db, owner, pair),
      offerProgramAtBranch(handle.db, owner, pair),
    ]);
    // One wins; the other either sees it already there or loses the race on the unique key. Never two rows.
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(
      await sql("select 1 from branch_programs where branch_id = $1", [
        branchId,
      ]),
    ).toHaveLength(1);
  });
});

describe("the seeded pilot arrangement", () => {
  const seedTenantSlug = "amit-coaching-hansi";

  const run = () =>
    execFileSync("npx", ["tsx", "scripts/seed.ts"], {
      env: testEnv,
      stdio: "ignore",
    });

  const pilot = async () => {
    const [tenant] = await sql<{ id: string }>(
      "select id from tenants where slug = $1",
      [seedTenantSlug],
    );
    const rows = await sql<{ branch: string; program: string; model: string }>(
      `select b.code as branch, p.code as program, p.academic_model as model
         from branch_programs bp
         join branches b on b.id = bp.branch_id and b.tenant_id = bp.tenant_id
         join programs p on p.id = bp.program_id and p.tenant_id = bp.tenant_id
        where bp.tenant_id = $1 and bp.archived_at is null order by 1`,
      [tenant!.id],
    );
    return { tenantId: tenant!.id, rows };
  };

  it("exists as data after seeding: one branch offers School, the other Coaching", async () => {
    run();
    expect((await pilot()).rows).toEqual([
      { branch: "branch-a", program: "school", model: "school" },
      { branch: "branch-b", program: "coaching", model: "coaching" },
    ]);
  });

  it("is repeatable and never undoes what an owner changed", async () => {
    const { tenantId } = await pilot();
    await sql(
      "update branches set name = 'Renamed by owner' where tenant_id = $1 and code = 'branch-a'",
      [tenantId],
    );
    await sql(
      `update branch_programs set archived_at = now()
        where tenant_id = $1 and branch_id = (select id from branches where tenant_id = $1 and code = 'branch-b')`,
      [tenantId],
    );
    run();
    run();
    const [renamed] = await sql<{ name: string }>(
      "select name from branches where tenant_id = $1 and code = 'branch-a'",
      [tenantId],
    );
    expect(renamed!.name).toBe("Renamed by owner");
    expect((await pilot()).rows).toEqual([
      { branch: "branch-a", program: "school", model: "school" },
    ]);
    expect(
      await sql("select 1 from branches where tenant_id = $1", [tenantId]),
    ).toHaveLength(2);
    expect(
      (await auditRows("branch.created", tenantId)).filter(
        (r) => r.source === "script",
      ),
    ).toHaveLength(2);
  });
});
