import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
import { archiveBranch, createBranch } from "@/modules/organisation";
import {
  MembershipAlreadyLinkedError,
  MembershipUnavailableError,
  StaffAlreadyLinkedError,
  StaffArchivedError,
  StaffBranchUnavailableError,
  StaffNotFoundError,
  archiveStaff,
  createStaff,
  getOwnStaffProfileId,
  getStaff,
  linkStaffAccount,
  listLinkableAccounts,
  listStaff,
  listStaffBranchOptions,
  restoreStaff,
  unlinkStaffAccount,
  updateStaff,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 14A acceptance tests on a real, throwaway PostgreSQL database: staff records, tenant and branch isolation, one
 * account per staff record, a teacher's own profile, and what the database itself refuses.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_staff_${process.pid}_${Date.now()}`;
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
let ownerNorth: AccessContext; // staff.manage, limited to north
let principalNorth: AccessContext; // staff.read only, limited to north
let teacher: AccessContext; // no staff permission
let teacherTwo: AccessContext;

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

let counter = 0;
const person = (homeBranchId: string, extra: Record<string, string> = {}) => ({
  fullName: `Teacher ${++counter}`,
  homeBranchId,
  employmentStatus: "active" as const,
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
  ids.old = (
    await createBranch(handle.db, owner, { code: "old", name: "Old" })
  ).id;
  ids.betaBranch = (
    await createBranch(handle.db, ownerBeta, { code: "main", name: "Main" })
  ).id;

  // A tenant-made role with staff.manage (the owner role itself can never be branch-limited).
  const [role] = await sql<{ id: string }>(
    "insert into roles (tenant_id, key, name) values ($1, 'staff_admin', 'Staff admin') returning id",
    [ids.alpha],
  );
  await sql(
    "insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where key in ('portal.admin.access', 'staff.read', 'staff.manage')",
    [ids.alpha, role!.id],
  );
  const ownerNorthId = await member(
    ids.alpha,
    "staff-admin-north@example.in",
    "staff_admin",
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const teacherTwoId = await member(
    ids.alpha,
    "teacher2@example.in",
    "teacher",
  );
  for (const userId of [ownerNorthId, principalId]) {
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId, branchIds: [ids.north] },
      script,
    );
  }
  ownerNorth = await contextOf(ownerNorthId, ids.alpha);
  principalNorth = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  teacherTwo = await contextOf(teacherTwoId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("creating and editing staff records", () => {
  it("creates a record, reads it back and writes an activity row without personal values", async () => {
    const { id } = await createStaff(
      handle.db,
      owner,
      person(ids.north, {
        subjectExpertise: "Physics, Mathematics",
        joinedOn: "2025-04-01",
      }),
    );
    const record = await getStaff(handle.db, owner, id);
    expect(record).toMatchObject({
      homeBranchName: "North",
      employmentStatus: "active",
      subjectExpertise: "Physics, Mathematics",
      joinedOn: "2025-04-01",
      leftOn: null,
      account: null,
      isOwn: false,
    });
    const [audit] = await sql<{ new_values: unknown }>(
      "select new_values from audit_logs where action = 'staff.created' and resource_id = $1",
      [id],
    );
    expect(JSON.stringify(audit!.new_values)).not.toContain(record.fullName);
  });

  it("updates only what changed, and logs field names, not values", async () => {
    const input = person(ids.north);
    const { id } = await createStaff(handle.db, owner, input);
    expect(await updateStaff(handle.db, owner, id, input)).toEqual({
      change: "none",
    });
    expect(
      await updateStaff(handle.db, owner, id, {
        ...input,
        homeBranchId: ids.south,
        employmentStatus: "left",
        leftOn: "2026-11-30",
      }),
    ).toEqual({ change: "updated" });
    const [audit] = await sql<{ new_values: { fields: string[] } }>(
      "select new_values from audit_logs where action = 'staff.updated' and resource_id = $1",
      [id],
    );
    expect(audit!.new_values.fields.sort()).toEqual(
      ["employmentStatus", "homeBranchId", "leftOn"].sort(),
    );
  });

  it("refuses bad input before touching the database", async () => {
    await expect(
      createStaff(handle.db, owner, {
        ...person(ids.north),
        leftOn: "2026-01-01",
      }),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("refuses an archived branch, another institute's branch and a branch outside the person's scope", async () => {
    await archiveBranch(handle.db, owner, ids.old);
    for (const [context, branchId] of [
      [owner, ids.old],
      [owner, ids.betaBranch],
      [ownerNorth, ids.south],
    ] as const) {
      await expect(
        createStaff(handle.db, context, person(branchId!)),
      ).rejects.toBeInstanceOf(StaffBranchUnavailableError);
    }
    const options = await listStaffBranchOptions(handle.db, ownerNorth);
    expect(options.map((o) => o.name)).toEqual(["North"]);
  });

  it("archives and restores without deleting, and refuses edits while archived", async () => {
    const input = person(ids.north);
    const { id } = await createStaff(handle.db, owner, input);
    expect(await archiveStaff(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    expect(await archiveStaff(handle.db, owner, id)).toEqual({
      change: "none",
    });
    await expect(
      updateStaff(handle.db, owner, id, { ...input, fullName: "Renamed" }),
    ).rejects.toBeInstanceOf(StaffArchivedError);
    const listed = await listStaff(handle.db, owner, {
      search: input.fullName,
    });
    expect(listed.items).toHaveLength(0);
    const withArchived = await listStaff(handle.db, owner, {
      search: input.fullName,
      includeArchived: true,
    });
    expect(withArchived.items).toHaveLength(1);
    expect(await restoreStaff(handle.db, owner, id)).toEqual({
      change: "restored",
    });
    expect(
      Number(
        (
          await sql("select count(*)::int as n from staff where id = $1", [id])
        )[0]!.n,
      ),
    ).toBe(1);
  });
});

describe("who sees and changes staff records", () => {
  let northId: string;
  let southId: string;
  beforeAll(async () => {
    northId = (await createStaff(handle.db, owner, person(ids.north))).id;
    southId = (await createStaff(handle.db, owner, person(ids.south))).id;
  });

  it("a branch-limited reader sees only staff whose home branch is theirs", async () => {
    const list = await listStaff(handle.db, principalNorth, { page: 1 });
    expect(list.items.every((i) => i.homeBranchName === "North")).toBe(true);
    expect(list.items.map((i) => i.id)).toContain(northId);
    await expect(
      getStaff(handle.db, principalNorth, southId),
    ).rejects.toBeInstanceOf(StaffNotFoundError);
  });

  it("reading is not changing", async () => {
    await expect(
      updateStaff(handle.db, principalNorth, northId, person(ids.north)),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      archiveStaff(handle.db, principalNorth, northId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("a branch-limited manager cannot change, or move a record into, another branch", async () => {
    await expect(
      archiveStaff(handle.db, ownerNorth, southId),
    ).rejects.toBeInstanceOf(StaffNotFoundError);
    const own = await getStaff(handle.db, owner, northId);
    await expect(
      updateStaff(handle.db, ownerNorth, northId, {
        fullName: own.fullName,
        homeBranchId: ids.south,
        employmentStatus: "active",
      }),
    ).rejects.toBeInstanceOf(StaffBranchUnavailableError);
  });

  it("another institute sees nothing and changes nothing", async () => {
    await expect(
      getStaff(handle.db, ownerBeta, northId),
    ).rejects.toBeInstanceOf(StaffNotFoundError);
    await expect(
      archiveStaff(handle.db, ownerBeta, northId),
    ).rejects.toBeInstanceOf(StaffNotFoundError);
    expect((await listStaff(handle.db, ownerBeta)).items).toHaveLength(0);
  });

  it("a malformed id is simply not found", async () => {
    await expect(getStaff(handle.db, owner, "nope")).rejects.toBeInstanceOf(
      StaffNotFoundError,
    );
    await expect(archiveStaff(handle.db, owner, "nope")).rejects.toBeInstanceOf(
      StaffNotFoundError,
    );
  });

  it("a teacher without staff.read cannot list staff or open someone else's record", async () => {
    await expect(listStaff(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(getStaff(handle.db, teacher, northId)).rejects.toBeInstanceOf(
      StaffNotFoundError,
    );
  });
});

describe("linking a staff record to a sign-in account", () => {
  it("links one account to one record, and the teacher then sees only their own profile", async () => {
    const mine = (await createStaff(handle.db, owner, person(ids.south))).id;
    const other = (await createStaff(handle.db, owner, person(ids.south))).id;
    const before = await listLinkableAccounts(handle.db, owner);
    expect(before.map((a) => a.membershipId)).toContain(teacher.membershipId);

    expect(
      await linkStaffAccount(handle.db, owner, mine, teacher.membershipId),
    ).toEqual({ change: "linked" });
    const after = await listLinkableAccounts(handle.db, owner);
    expect(after.map((a) => a.membershipId)).not.toContain(
      teacher.membershipId,
    );

    const own = await getStaff(handle.db, teacher, mine);
    expect(own).toMatchObject({
      isOwn: true,
      account: { email: "teacher@example.in", active: true },
    });
    expect(await getOwnStaffProfileId(handle.db, teacher)).toBe(mine);
    await expect(getStaff(handle.db, teacher, other)).rejects.toBeInstanceOf(
      StaffNotFoundError,
    );
    // Own profile is not a licence to change it.
    await expect(
      updateStaff(handle.db, teacher, mine, person(ids.south)),
    ).rejects.toBeInstanceOf(AccessDeniedError);

    // A second link: the account is taken, and the record already has one.
    await expect(
      linkStaffAccount(handle.db, owner, other, teacher.membershipId),
    ).rejects.toBeInstanceOf(MembershipAlreadyLinkedError);
    await expect(
      linkStaffAccount(handle.db, owner, mine, teacherTwo.membershipId),
    ).rejects.toBeInstanceOf(StaffAlreadyLinkedError);

    // An archived record no longer counts as the person's profile.
    await archiveStaff(handle.db, owner, mine);
    expect(await getOwnStaffProfileId(handle.db, teacher)).toBeNull();
    await restoreStaff(handle.db, owner, mine);

    expect(await unlinkStaffAccount(handle.db, owner, mine)).toEqual({
      change: "unlinked",
    });
    expect(await unlinkStaffAccount(handle.db, owner, mine)).toEqual({
      change: "none",
    });
    await expect(getStaff(handle.db, teacher, mine)).rejects.toBeInstanceOf(
      StaffNotFoundError,
    );
  });

  it("refuses another institute's membership, a revoked one and a made-up one", async () => {
    const id = (await createStaff(handle.db, owner, person(ids.north))).id;
    const revokedUser = await member(ids.alpha, "gone@example.in", "teacher");
    const [revoked] = await sql<{ id: string }>(
      "update tenant_memberships set status = 'revoked', revoked_at = now() where tenant_id = $1 and user_id = $2 returning id",
      [ids.alpha, revokedUser],
    );
    for (const membershipId of [
      ownerBeta.membershipId,
      revoked!.id,
      "6a2b0c1d-0000-4000-8000-000000000000",
      "not-a-uuid",
    ]) {
      await expect(
        linkStaffAccount(handle.db, owner, id, membershipId),
      ).rejects.toBeInstanceOf(MembershipUnavailableError);
    }
    const linkable = await listLinkableAccounts(handle.db, owner);
    expect(linkable.map((a) => a.membershipId)).not.toContain(revoked!.id);
    expect(linkable.map((a) => a.membershipId)).not.toContain(
      ownerBeta.membershipId,
    );
  });

  it("needs staff.manage", async () => {
    const id = (await createStaff(handle.db, owner, person(ids.north))).id;
    await expect(
      linkStaffAccount(handle.db, principalNorth, id, teacherTwo.membershipId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listLinkableAccounts(handle.db, principalNorth),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("what the database refuses", () => {
  const insert = (values: Record<string, unknown>) => {
    const row = {
      tenant_id: ids.alpha,
      home_branch_id: ids.north,
      full_name: "Raw Row",
      ...values,
    };
    const keys = Object.keys(row);
    return handle.pool.query(
      `insert into staff (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
  };

  it("a home branch from another institute", async () => {
    await expect(insert({ home_branch_id: ids.betaBranch })).rejects.toThrow(
      /staff_home_branch_fk/,
    );
  });
  it("a membership from another institute", async () => {
    await expect(
      insert({ membership_id: ownerBeta.membershipId }),
    ).rejects.toThrow(/staff_membership_fk/);
  });
  it("two records for one membership", async () => {
    await insert({ membership_id: teacherTwo.membershipId });
    await expect(
      insert({ membership_id: teacherTwo.membershipId }),
    ).rejects.toThrow(/staff_tenant_membership_key/);
  });
  it("a leaving date for someone who has not left, or before joining", async () => {
    await expect(insert({ left_on: "2026-01-01" })).rejects.toThrow(
      /staff_left_on_only_when_left/,
    );
    await expect(
      insert({
        employment_status: "left",
        joined_on: "2026-02-01",
        left_on: "2026-01-01",
      }),
    ).rejects.toThrow(/staff_dates_order/);
  });
  it("an unknown status, a blank name and over-long expertise", async () => {
    await expect(insert({ employment_status: "fired" })).rejects.toThrow(
      /staff_employment_status_valid/,
    );
    await expect(insert({ full_name: "  " })).rejects.toThrow(
      /staff_full_name_valid/,
    );
    await expect(
      insert({ subject_expertise: "x".repeat(201) }),
    ).rejects.toThrow(/staff_subject_expertise_valid/);
  });
  it("keeps updated_at honest for raw updates", async () => {
    const [row] = await sql<{ id: string; updated_at: Date }>(
      "insert into staff (tenant_id, home_branch_id, full_name) values ($1, $2, 'Clock') returning id, updated_at",
      [ids.alpha, ids.north],
    );
    await sql("update staff set updated_at = '2000-01-01' where id = $1", [
      row!.id,
    ]);
    const [after] = await sql<{ updated_at: Date }>(
      "select updated_at from staff where id = $1",
      [row!.id],
    );
    expect(after!.updated_at.getFullYear()).toBeGreaterThan(2000);
  });
});
