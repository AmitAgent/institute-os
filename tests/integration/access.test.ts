import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  LastOwnerError,
  MembershipNotFoundError,
  RoleNotFoundError,
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  revokeMembershipUnchecked,
  unassignRoleUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  assignRole,
  grantMembership,
  revokeMembership,
  unassignRole,
} from "@/modules/identity-access/memberships";
import { PERMISSION_KEYS } from "@/modules/identity-access/permissions";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  ensureRoleTemplates,
  syncAccessForAllTenants,
  syncPermissionCatalogue,
} from "@/modules/identity-access/role-sync";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import { templateClause } from "./template-db";

/**
 * Phase 06 acceptance tests against a real, throwaway PostgreSQL database built from the migrations:
 * unauthenticated, cross-tenant, no-permission and revoked-membership denial, owner safeguards, audit
 * log immutability and the database constraints that keep tenants apart.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_access_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();

let handle: DbHandle;
const script = { userId: null, source: "script" as const };

const ids = {} as Record<
  | "tenantA"
  | "tenantB"
  | "owner"
  | "teacher"
  | "accountant"
  | "parent"
  | "outsider"
  | "ownerB",
  string
>;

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

const access = (userId: string | null, tenantId: string | null) =>
  resolveAccess(handle.db, { userId, tenantId });

async function contextOf(
  userId: string,
  tenantId: string,
): Promise<AccessContext> {
  const result = await access(userId, tenantId);
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

const auditCount = async (action: string, tenantId?: string) =>
  Number(
    (
      await sql<{ n: string }>(
        "select count(*) as n from audit_logs where action = $1 and ($2::uuid is null or tenant_id = $2)",
        [action, tenantId ?? null],
      )
    )[0]!.n,
  );

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
    },
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });

  ids.tenantA = await makeTenant("alpha");
  ids.tenantB = await makeTenant("beta");
  ids.owner = await makeUser("owner@example.in");
  ids.ownerB = await makeUser("owner-b@example.in");
  ids.teacher = await makeUser("teacher@example.in");
  ids.accountant = await makeUser("accountant@example.in");
  ids.parent = await makeUser("parent@example.in");
  ids.outsider = await makeUser("outsider@example.in");

  await ensureRoleTemplates(handle.db, ids.tenantA);
  await ensureRoleTemplates(handle.db, ids.tenantB);
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.tenantA, userId: ids.owner },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.tenantB, userId: ids.ownerB },
    script,
  );
  for (const [user, role] of [
    [ids.teacher, "teacher"],
    [ids.accountant, "accountant"],
    [ids.parent, "parent"],
  ] as const) {
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    await assignRoleUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user, roleKey: role },
      script,
    );
  }
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("catalogue and templates", () => {
  it("copies every code-defined permission into the database", async () => {
    const rows = await sql<{ key: string }>("select key from permissions");
    expect(rows.map((r) => r.key).sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it("creates every template role for each institute, and repeating changes nothing", async () => {
    const before = await sql("select id from roles where tenant_id = $1", [
      ids.tenantA,
    ]);
    expect(before).toHaveLength(ROLE_TEMPLATES.length);
    const again = await ensureRoleTemplates(handle.db, ids.tenantA);
    expect(again).toEqual({ rolesCreated: [], ownerPermissionsAdded: 0 });
    await syncPermissionCatalogue(handle.db);
    expect(
      await sql("select id from roles where tenant_id = $1", [ids.tenantA]),
    ).toHaveLength(before.length);
  });

  it("stores the owner's permissions as explicit rows (no wildcard)", async () => {
    const rows = await sql<{ key: string }>(
      `select p.key from role_permissions rp
         join roles r on r.id = rp.role_id and r.tenant_id = rp.tenant_id
         join permissions p on p.id = rp.permission_id
        where r.tenant_id = $1 and r.key = 'owner'`,
      [ids.tenantA],
    );
    expect(rows.map((r) => r.key).sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it("adds a missing permission to the owner but leaves customised roles alone", async () => {
    await sql(
      `delete from role_permissions where role_id = (select id from roles where tenant_id = $1 and key = 'owner')
         and permission_id = (select id from permissions where key = 'audit.read')`,
      [ids.tenantB],
    );
    await sql(
      `delete from role_permissions where role_id = (select id from roles where tenant_id = $1 and key = 'teacher')
         and permission_id = (select id from permissions where key = 'attendance.manage')`,
      [ids.tenantB],
    );
    const result = await syncAccessForAllTenants(handle.db);
    expect(result.tenants).toBe(2);
    const keys = async (role: string) =>
      (
        await sql<{ key: string }>(
          `select p.key from role_permissions rp join roles r on r.id = rp.role_id
             join permissions p on p.id = rp.permission_id where r.tenant_id = $1 and r.key = $2`,
          [ids.tenantB, role],
        )
      ).map((r) => r.key);
    expect(await keys("owner")).toContain("audit.read");
    expect(await keys("teacher")).not.toContain("attendance.manage");
  });
});

describe("access resolution", () => {
  it("denies an unauthenticated request", async () => {
    expect(await access(null, ids.tenantA)).toEqual({
      ok: false,
      reason: "unauthenticated",
    });
  });

  it("denies when the host matched no institute", async () => {
    expect(await access(ids.owner, null)).toEqual({
      ok: false,
      reason: "no_tenant",
    });
  });

  it("denies a signed-in user who belongs to no institute", async () => {
    expect(await access(ids.outsider, ids.tenantA)).toEqual({
      ok: false,
      reason: "no_membership",
    });
  });

  it("denies a user from institute A everything in institute B", async () => {
    expect((await access(ids.owner, ids.tenantA)).ok).toBe(true);
    expect(await access(ids.owner, ids.tenantB)).toEqual({
      ok: false,
      reason: "no_membership",
    });
    expect(await access(ids.teacher, ids.tenantB)).toEqual({
      ok: false,
      reason: "no_membership",
    });
    expect((await access(ids.ownerB, ids.tenantB)).ok).toBe(true);
    expect(await access(ids.ownerB, ids.tenantA)).toEqual({
      ok: false,
      reason: "no_membership",
    });
  });

  it("gives each role only its own permissions (no permission means no access)", async () => {
    const teacher = await contextOf(ids.teacher, ids.tenantA);
    expect(can(teacher, "attendance.manage")).toBe(true);
    expect(can(teacher, "fees.read")).toBe(false);
    expect(can(teacher, "staff.manage")).toBe(false);
    const parent = await contextOf(ids.parent, ids.tenantA);
    expect(can(parent, "portal.parent.access")).toBe(true);
    expect(can(parent, "portal.admin.access")).toBe(false);
    const owner = await contextOf(ids.owner, ids.tenantA);
    for (const key of PERMISSION_KEYS) expect(can(owner, key)).toBe(true);
  });

  it("gives a member with no role no permissions at all", async () => {
    const user = await makeUser("norole@example.in");
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    const ctx = await contextOf(user, ids.tenantA);
    expect(ctx.permissions.size).toBe(0);
    expect(can(ctx, "portal.admin.access")).toBe(false);
  });

  it("ignores permissions in the database that the code does not know", async () => {
    await sql(
      "insert into permissions (key, module, description) values ('legacy.removed', 'legacy', 'old')",
    );
    await sql(
      `insert into role_permissions (tenant_id, role_id, permission_id)
         select r.tenant_id, r.id, p.id from roles r, permissions p
          where r.tenant_id = $1 and r.key = 'accountant' and p.key = 'legacy.removed'`,
      [ids.tenantA],
    );
    const ctx = await contextOf(ids.accountant, ids.tenantA);
    expect([...ctx.permissions]).not.toContain("legacy.removed");
    expect(can(ctx, "fees.read")).toBe(true);
  });
});

describe("revocation takes effect on the next request", () => {
  it("denies a revoked membership at once, and access returns when it is granted again", async () => {
    const user = await makeUser("temp@example.in");
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    await assignRoleUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user, roleKey: "accountant" },
      script,
    );
    expect((await access(user, ids.tenantA)).ok).toBe(true);

    const revoked = await revokeMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    expect(revoked.change).toBe("revoked");
    expect(await access(user, ids.tenantA)).toEqual({
      ok: false,
      reason: "no_membership",
    });

    expect(
      (
        await revokeMembershipUnchecked(
          handle.db,
          { tenantId: ids.tenantA, userId: user },
          script,
        )
      ).change,
    ).toBe("none");

    const back = await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    expect(back.change).toBe("reactivated");
    expect((await access(user, ids.tenantA)).ok).toBe(true);
  });

  it("removes permissions as soon as a role is unassigned or archived", async () => {
    const user = await makeUser("rolechange@example.in");
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    await assignRoleUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user, roleKey: "teacher" },
      script,
    );
    expect(can(await contextOf(user, ids.tenantA), "attendance.read")).toBe(
      true,
    );

    await unassignRoleUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user, roleKey: "teacher" },
      script,
    );
    expect(can(await contextOf(user, ids.tenantA), "attendance.read")).toBe(
      false,
    );

    await assignRoleUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user, roleKey: "teacher" },
      script,
    );
    await sql(
      "update roles set archived_at = now() where tenant_id = $1 and key = 'teacher'",
      [ids.tenantA],
    );
    expect(can(await contextOf(user, ids.tenantA), "attendance.read")).toBe(
      false,
    );
    await sql(
      "update roles set archived_at = null where tenant_id = $1 and key = 'teacher'",
      [ids.tenantA],
    );
  });

  it("does not let a revoked member be given a role", async () => {
    const user = await makeUser("revoked-role@example.in");
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    await revokeMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: user },
      script,
    );
    await expect(
      assignRoleUnchecked(
        handle.db,
        { tenantId: ids.tenantA, userId: user, roleKey: "teacher" },
        script,
      ),
    ).rejects.toBeInstanceOf(MembershipNotFoundError);
  });
});

describe("checked services", () => {
  it("refuse a user without the permission and change nothing", async () => {
    const teacher = await contextOf(ids.teacher, ids.tenantA);
    const target = await makeUser("target1@example.in");
    await expect(
      grantMembership(handle.db, teacher, { userId: target }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      revokeMembership(handle.db, teacher, { userId: ids.parent }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      assignRole(handle.db, teacher, { userId: ids.parent, roleKey: "owner" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      unassignRole(handle.db, teacher, { userId: ids.owner, roleKey: "owner" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect((await access(target, ids.tenantA)).ok).toBe(false);
    expect((await access(ids.parent, ids.tenantA)).ok).toBe(true);
  });

  it("let an owner grant, assign, unassign and revoke inside their own institute, with audit rows", async () => {
    const owner = await contextOf(ids.owner, ids.tenantA);
    const user = await makeUser("staff@example.in");
    await grantMembership(handle.db, owner, {
      userId: user,
      reason: "new hire",
    });
    await assignRole(handle.db, owner, {
      userId: user,
      roleKey: "admission_assistant",
    });
    expect(can(await contextOf(user, ids.tenantA), "admissions.manage")).toBe(
      true,
    );
    await unassignRole(handle.db, owner, {
      userId: user,
      roleKey: "admission_assistant",
    });
    await revokeMembership(handle.db, owner, { userId: user });
    expect((await access(user, ids.tenantA)).ok).toBe(false);

    const rows = await sql<{
      action: string;
      actor_user_id: string;
      source: string;
      reason: string | null;
    }>(
      `select action, actor_user_id, source, reason from audit_logs
        where tenant_id = $1 and resource_id in (select id::text from tenant_memberships where user_id = $2)
        order by created_at`,
      [ids.tenantA, user],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "membership.granted",
      "role.assigned",
      "role.unassigned",
      "membership.revoked",
    ]);
    expect(
      rows.every((r) => r.actor_user_id === ids.owner && r.source === "app"),
    ).toBe(true);
    expect(rows[0]!.reason).toBe("new hire");
  });

  it("cannot reach another institute: the tenant comes from the context, not the input", async () => {
    const owner = await contextOf(ids.owner, ids.tenantA);
    const victim = await makeUser("victim@example.in");
    await grantMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantB, userId: victim },
      script,
    );
    await expect(
      revokeMembership(handle.db, owner, {
        userId: victim,
        // @ts-expect-error a tenantId is not accepted and is ignored
        tenantId: ids.tenantB,
      }),
    ).rejects.toBeInstanceOf(MembershipNotFoundError);
    expect((await access(victim, ids.tenantB)).ok).toBe(true);
    await expect(
      assignRole(handle.db, owner, { userId: victim, roleKey: "owner" }),
    ).rejects.toBeInstanceOf(MembershipNotFoundError);
  });

  it("validates input", async () => {
    const owner = await contextOf(ids.owner, ids.tenantA);
    await expect(
      grantMembership(handle.db, owner, { userId: "not-a-uuid" }),
    ).rejects.toThrow();
    await expect(
      assignRole(handle.db, owner, { userId: ids.parent, roleKey: "Bad Key!" }),
    ).rejects.toThrow();
    await expect(
      assignRole(handle.db, owner, {
        userId: ids.parent,
        roleKey: "no_such_role",
      }),
    ).rejects.toBeInstanceOf(RoleNotFoundError);
  });
});

describe("owner safeguards", () => {
  it("never lets the last active owner be revoked or lose the owner role", async () => {
    await expect(
      revokeMembershipUnchecked(
        handle.db,
        { tenantId: ids.tenantB, userId: ids.ownerB },
        script,
      ),
    ).rejects.toBeInstanceOf(LastOwnerError);
    await expect(
      unassignRoleUnchecked(
        handle.db,
        { tenantId: ids.tenantB, userId: ids.ownerB, roleKey: "owner" },
        script,
      ),
    ).rejects.toBeInstanceOf(LastOwnerError);
    expect((await access(ids.ownerB, ids.tenantB)).ok).toBe(true);
  });

  it("allows it once a second owner exists, and then protects the remaining one", async () => {
    const second = await makeUser("second-owner@example.in");
    await bootstrapOwnerUnchecked(
      handle.db,
      { tenantId: ids.tenantB, userId: second },
      script,
    );
    await revokeMembershipUnchecked(
      handle.db,
      { tenantId: ids.tenantB, userId: ids.ownerB },
      script,
    );
    await expect(
      revokeMembershipUnchecked(
        handle.db,
        { tenantId: ids.tenantB, userId: second },
        script,
      ),
    ).rejects.toBeInstanceOf(LastOwnerError);
  });

  it("holds under concurrent removals of the only two owners", async () => {
    const t = await makeTenant("gamma");
    await ensureRoleTemplates(handle.db, t);
    const a = await makeUser("co-a@example.in");
    const b = await makeUser("co-b@example.in");
    await bootstrapOwnerUnchecked(
      handle.db,
      { tenantId: t, userId: a },
      script,
    );
    await bootstrapOwnerUnchecked(
      handle.db,
      { tenantId: t, userId: b },
      script,
    );
    const results = await Promise.allSettled([
      revokeMembershipUnchecked(handle.db, { tenantId: t, userId: a }, script),
      revokeMembershipUnchecked(handle.db, { tenantId: t, userId: b }, script),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [row] = await sql<{ n: string }>(
      "select count(*) as n from tenant_memberships where tenant_id = $1 and status = 'active'",
      [t],
    );
    expect(Number(row!.n)).toBe(1);
  });

  it("bootstrapOwner is safe to repeat", async () => {
    const result = await bootstrapOwnerUnchecked(
      handle.db,
      { tenantId: ids.tenantA, userId: ids.owner },
      script,
    );
    expect(result).toEqual({ membership: "none", role: "none" });
  });
});

describe("audit log", () => {
  it("records the sync and setup work with source 'script' and no actor", async () => {
    expect(await auditCount("role.created_from_template", ids.tenantA)).toBe(
      ROLE_TEMPLATES.length,
    );
    const [row] = await sql<{ actor_user_id: string | null; source: string }>(
      "select actor_user_id, source from audit_logs where action = 'membership.granted' and tenant_id = $1 order by created_at limit 1",
      [ids.tenantA],
    );
    expect(row).toEqual({ actor_user_id: null, source: "script" });
  });

  it("rejects update, delete and truncate for everyone, including the application", async () => {
    await expect(
      sql("update audit_logs set action = 'tampered'"),
    ).rejects.toThrow(/append-only/);
    await expect(sql("delete from audit_logs")).rejects.toThrow(/append-only/);
    await expect(sql("truncate audit_logs")).rejects.toThrow(/append-only/);
    expect(await auditCount("tampered")).toBe(0);
  });

  it("is checked by the database: unknown outcome or source is refused", async () => {
    await expect(
      sql(
        "insert into audit_logs (tenant_id, action, resource_type, resource_id, source) values ($1, 'x', 'y', 'z', 'robot')",
        [ids.tenantA],
      ),
    ).rejects.toThrow(/audit_logs_source_valid/);
  });
});

describe("database constraints keep institutes apart", () => {
  it("allows one membership per user per institute", async () => {
    await expect(
      sql(
        "insert into tenant_memberships (tenant_id, user_id) values ($1, $2)",
        [ids.tenantA, ids.owner],
      ),
    ).rejects.toThrow(/tenant_memberships_tenant_user_key/);
  });

  it("rejects a role assignment that links a membership of A to a role of B", async () => {
    const [membership] = await sql<{ id: string }>(
      "select id from tenant_memberships where tenant_id = $1 and user_id = $2",
      [ids.tenantA, ids.teacher],
    );
    const [roleB] = await sql<{ id: string }>(
      "select id from roles where tenant_id = $1 and key = 'owner'",
      [ids.tenantB],
    );
    await expect(
      sql(
        "insert into user_role_assignments (tenant_id, membership_id, role_id) values ($1, $2, $3)",
        [ids.tenantA, membership!.id, roleB!.id],
      ),
    ).rejects.toThrow(/user_role_assignments_tenant_role_fk/);
    await expect(
      sql(
        "insert into user_role_assignments (tenant_id, membership_id, role_id) values ($1, $2, $3)",
        [ids.tenantB, membership!.id, roleB!.id],
      ),
    ).rejects.toThrow(/user_role_assignments_tenant_membership_fk/);
  });

  it("rejects a role permission that points at another institute's role", async () => {
    const [roleB] = await sql<{ id: string }>(
      "select id from roles where tenant_id = $1 and key = 'teacher'",
      [ids.tenantB],
    );
    const [perm] = await sql<{ id: string }>(
      "select id from permissions where key = 'fees.manage'",
    );
    await expect(
      sql(
        "insert into role_permissions (tenant_id, role_id, permission_id) values ($1, $2, $3)",
        [ids.tenantA, roleB!.id, perm!.id],
      ),
    ).rejects.toThrow(/role_permissions_tenant_role_fk/);
  });

  it("keeps the membership status and revoked_at consistent", async () => {
    await expect(
      sql(
        "update tenant_memberships set status = 'revoked' where tenant_id = $1 and user_id = $2",
        [ids.tenantA, ids.parent],
      ),
    ).rejects.toThrow(/tenant_memberships_revoked_consistent/);
  });

  it("only accepts well-formed permission keys and role keys", async () => {
    await expect(
      sql(
        "insert into permissions (key, module, description) values ('Bad Key', 'x', 'y')",
      ),
    ).rejects.toThrow(/permissions_key_format/);
    await expect(
      sql(
        "insert into roles (tenant_id, key, name) values ($1, 'Bad Key', 'x')",
        [ids.tenantA],
      ),
    ).rejects.toThrow(/roles_key_format/);
  });
});
