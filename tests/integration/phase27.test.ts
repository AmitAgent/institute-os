import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { MockStorage } from "@/integrations/storage/mock";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  can,
  canOnResource,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { createGuardian } from "@/modules/students/guardians";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  createFeeHead,
  createFeeStructure,
  updateFeeStructure,
} from "@/modules/finance/configuration";
import {
  attachToTask,
  cancelApproval,
  cancelTask,
  changeFeeStructure,
  completeTask,
  createTask,
  decideApproval,
  getTask,
  grantPermission,
  listApprovals,
  listGrants,
  listTaskAttachments,
  listTasks,
  reassignTask,
  reviewTask,
  revokeGrant,
  saveApprovalPolicy,
  startTask,
  taskFileLink,
  taskHistory,
} from "@/modules/tasks-approvals";
import { templateClause } from "./template-db";

/**
 * Phase 27 acceptance tests on a real, throwaway PostgreSQL database: tasks (27A.1), temporary grants (27A.2) and the
 * approval engine with fee-structure changes (27B).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p27_${process.pid}_${Date.now()}`;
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
const ids = {} as Record<string, string>;
const ctx = {} as Record<string, AccessContext>;
const script = { userId: null, source: "script" as const };
const storage = new MockStorage("phase27-test-secret");
const pdf = {
  name: "proof.pdf",
  bytes: new TextEncoder().encode("%PDF-1.7\np27\n"),
};

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  return row!.id;
}
async function user(email: string) {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function member(
  tenantId: string,
  email: string,
  roleKey: string | null,
  branchIds: string[] | null = null,
) {
  const userId = await user(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  if (roleKey)
    await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  if (branchIds)
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId, userId, branchIds },
      script,
    );
  return userId;
}
export async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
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
  for (const t of [ids.alpha, ids.beta])
    await ensureRoleTemplates(handle.db, t);

  ids.owner = await user("p27-owner@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ids.owner },
    script,
  );
  ctx.owner = await contextOf(ids.owner, ids.alpha);
  ids.north = (
    await createBranch(handle.db, ctx.owner, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(handle.db, ctx.owner, { code: "south", name: "South" })
  ).id;

  ids.principal = await member(
    ids.alpha,
    "p27-principal@example.in",
    "principal",
    [ids.north],
  );
  ids.teacher = await member(ids.alpha, "p27-teacher@example.in", "teacher", [
    ids.north,
  ]);
  ids.southTeacher = await member(
    ids.alpha,
    "p27-south@example.in",
    "teacher",
    [ids.south],
  );
  ids.accountant = await member(
    ids.alpha,
    "p27-accountant@example.in",
    "accountant",
  );
  ids.parent = await member(ids.alpha, "p27-parent@example.in", "parent");
  ids.betaOwner = await user("p27-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ids.betaOwner },
    script,
  );
  for (const who of [
    "principal",
    "teacher",
    "southTeacher",
    "accountant",
    "parent",
  ])
    ctx[who] = await contextOf(ids[who]!, ids.alpha);
  ctx.betaOwner = await contextOf(ids.betaOwner, ids.beta);
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const task = (over: Record<string, unknown> = {}) => ({
  title: "Call the bank about the deposit",
  description: "",
  assigneeMembershipId: ctx.teacher!.membershipId,
  branchId: ids.north!,
  dueOn: "2026-12-20",
  priority: "normal" as const,
  requiresReview: true,
  resourceType: "" as const,
  resourceId: "",
  ...over,
});

// ---------------------------------------------------------------- 27A.1

describe("tasks (27A.1)", () => {
  it("a manager delegates; the assignee starts, completes with a note and evidence; the manager accepts", async () => {
    const { id } = await createTask(handle.db, ctx.principal!, task());
    expect(
      (await listTasks(handle.db, ctx.teacher!)).map((t) => t.id),
    ).toContain(id);

    await startTask(handle.db, ctx.teacher!, id);
    await attachToTask(handle.db, storage, ctx.teacher!, id, pdf);
    const [file] = await listTaskAttachments(handle.db, ctx.teacher!, id);
    expect(file!.fileName).toBe("proof.pdf");
    expect(
      await taskFileLink(handle.db, storage, ctx.principal!, id, file!.fileId),
    ).toMatch(/^\/api\/storage\/mock/);

    expect(
      await completeTask(
        handle.db,
        ctx.teacher!,
        id,
        "Spoke to the manager; deposit cleared.",
      ),
    ).toEqual({ status: "completed" });
    await reviewTask(handle.db, ctx.principal!, id, "accept");
    const done = await getTask(handle.db, ctx.teacher!, id);
    expect(done).toMatchObject({
      status: "closed",
      completionNote: "Spoke to the manager; deposit cleared.",
    });
    expect(
      (await taskHistory(handle.db, ctx.teacher!, id)).map((h) => h.action),
    ).toEqual([
      "task.created",
      "task.started",
      "task.file_attached",
      "task.completed",
      "task.accepted",
    ]);
  });

  it("a task without review closes on completion; closed tasks are frozen and never deleted", async () => {
    const { id } = await createTask(
      handle.db,
      ctx.owner!,
      task({ requiresReview: false }),
    );
    expect(await completeTask(handle.db, ctx.teacher!, id, "Done.")).toEqual({
      status: "closed",
    });
    await expect(startTask(handle.db, ctx.teacher!, id)).rejects.toMatchObject({
      reason: "state",
    });
    await expect(cancelTask(handle.db, ctx.owner!, id)).rejects.toMatchObject({
      reason: "state",
    });
    await expect(
      attachToTask(handle.db, storage, ctx.teacher!, id, pdf),
    ).rejects.toMatchObject({ reason: "state" });
    await expect(
      sql("update tasks set title = 'x' where id = $1", [id]),
    ).rejects.toThrow(/closed task cannot change/);
    await expect(sql("delete from tasks where id = $1", [id])).rejects.toThrow(
      /never deleted/,
    );
  });

  it("transitions: only the assignee works on it; reopening sends it back; nobody reviews their own task", async () => {
    const { id } = await createTask(handle.db, ctx.owner!, task());
    await expect(
      startTask(handle.db, ctx.principal!, id),
    ).rejects.toMatchObject({
      name: "AccessDeniedError",
    });
    await expect(
      completeTask(handle.db, ctx.teacher!, id, "   "),
    ).rejects.toMatchObject({ name: "ZodError" });
    await expect(
      reviewTask(handle.db, ctx.owner!, id, "accept"),
    ).rejects.toMatchObject({
      reason: "state",
    });
    await completeTask(handle.db, ctx.teacher!, id, "First try.");
    await expect(
      reviewTask(handle.db, ctx.teacher!, id, "accept"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await reviewTask(
      handle.db,
      ctx.owner!,
      id,
      "reopen",
      "Attach the bank slip.",
    );
    expect(await getTask(handle.db, ctx.teacher!, id)).toMatchObject({
      status: "in_progress",
      completionNote: null,
    });

    // A manager who is also the assignee cannot accept their own work.
    const own = await createTask(
      handle.db,
      ctx.owner!,
      task({ assigneeMembershipId: ctx.principal!.membershipId }),
    );
    await completeTask(handle.db, ctx.principal!, own.id, "Done it myself.");
    await expect(
      reviewTask(handle.db, ctx.principal!, own.id, "accept"),
    ).rejects.toMatchObject({ reason: "own_review" });
    await reviewTask(handle.db, ctx.owner!, own.id, "accept");
  });

  it("scope: managers only in their branches, assignees must work there, never a parent account", async () => {
    // The principal (North only) cannot make a South task, nor give a North task to the South teacher.
    await expect(
      createTask(handle.db, ctx.principal!, task({ branchId: ids.south! })),
    ).rejects.toMatchObject({ reason: "branch" });
    await expect(
      createTask(
        handle.db,
        ctx.owner!,
        task({ assigneeMembershipId: ctx.southTeacher!.membershipId }),
      ),
    ).rejects.toMatchObject({ reason: "assignee" });
    await expect(
      createTask(
        handle.db,
        ctx.owner!,
        task({ branchId: "", assigneeMembershipId: ctx.parent!.membershipId }),
      ),
    ).rejects.toMatchObject({ reason: "assignee" });
    // Without tasks.manage nobody creates tasks.
    await expect(
      createTask(handle.db, ctx.teacher!, task()),
    ).rejects.toMatchObject({
      name: "AccessDeniedError",
    });
    // A record reference must exist in this institute.
    await expect(
      createTask(
        handle.db,
        ctx.owner!,
        task({ resourceType: "payment", resourceId: randomUUID() }),
      ),
    ).rejects.toMatchObject({ reason: "resource" });

    // Visibility: the South teacher sees none of North's tasks; the principal sees North's; another institute nothing.
    const { id } = await createTask(handle.db, ctx.owner!, task());
    expect(await getTask(handle.db, ctx.southTeacher!, id)).toBeNull();
    expect(await getTask(handle.db, ctx.principal!, id)).not.toBeNull();
    expect(await listTasks(handle.db, ctx.betaOwner!, "all")).toEqual([]);
    const south = await createTask(
      handle.db,
      ctx.owner!,
      task({
        branchId: ids.south!,
        assigneeMembershipId: ctx.southTeacher!.membershipId,
      }),
    );
    expect(await getTask(handle.db, ctx.principal!, south.id)).toBeNull();
    await expect(
      cancelTask(handle.db, ctx.principal!, south.id),
    ).rejects.toMatchObject({
      reason: "not_found",
    });

    // Reassigning: only to someone who may work in the branch.
    await expect(
      reassignTask(handle.db, ctx.owner!, id, ctx.southTeacher!.membershipId),
    ).rejects.toMatchObject({ reason: "assignee" });
    await reassignTask(handle.db, ctx.owner!, id, ctx.principal!.membershipId);
    expect(
      (await getTask(handle.db, ctx.principal!, id))!.assigneeMembershipId,
    ).toBe(ctx.principal!.membershipId);
    expect(await getTask(handle.db, ctx.teacher!, id)).toBeNull();
    await cancelTask(handle.db, ctx.owner!, id);
  });
});

// ---------------------------------------------------------------- 27A.2

describe("temporary permission grants (27A.2)", () => {
  const grant = (over: Record<string, unknown> = {}) => ({
    membershipId: ctx.teacher!.membershipId,
    permission: "fees.read",
    days: 1,
    reason: "Cover the front desk on Saturday",
    resourceType: "" as const,
    resourceId: "",
    taskId: "",
    ...over,
  });
  const fresh = () => contextOf(ids.teacher!, ids.alpha!);

  it("a grant applies on the next request, revoking takes effect at once, and permanent roles are untouched", async () => {
    const before = [...(await fresh()).permissions].sort();
    expect(before).not.toContain("fees.read");
    const { id } = await grantPermission(handle.db, ctx.owner!, grant());
    expect((await fresh()).permissions.has("fees.read")).toBe(true);
    await revokeGrant(handle.db, ctx.owner!, id);
    expect([...(await fresh()).permissions].sort()).toEqual(before);
    await expect(revokeGrant(handle.db, ctx.owner!, id)).rejects.toMatchObject({
      reason: "revoked",
    });
    const audits = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(audits.map((a) => a.action)).toEqual([
      "permission_grant.created",
      "permission_grant.revoked",
    ]);
  });

  it.each([
    ["ahead of", 5_000],
    ["behind", -5_000],
  ])(
    "a grant works at once when the app's clock is %s the database's",
    async (_where, shift) => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + shift });
      try {
        const { id, expiresAt } = await grantPermission(
          handle.db,
          ctx.owner!,
          grant({ days: 30 }),
        );
        expect((await fresh()).permissions.has("fees.read")).toBe(true);
        const [row] = await sql<{ days: number; ends: Date; future: boolean }>(
          `select extract(epoch from expires_at - starts_at) / 86400 as days, expires_at as ends,
             starts_at > created_at as future from permission_grants where id = $1`,
          [id],
        );
        expect(Number(row!.days)).toBe(30);
        expect(row!.ends).toEqual(expiresAt);
        expect(row!.future).toBe(false);
        await revokeGrant(handle.db, ctx.owner!, id);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("expiry boundary: a grant one second past its end is gone; one a minute before it is live", async () => {
    const day = 86_400_000;
    // The database decides what is live, so the test counts from its clock.
    const [clock] = await sql<{ now: Date }>("select now()");
    const now = clock!.now.getTime();
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({ permission: "attendance.review" }),
      new Date(now - day - 1000),
    );
    expect((await fresh()).permissions.has("attendance.review")).toBe(false);
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({ permission: "exams.approve" }),
      new Date(now - day + 60_000),
    );
    expect((await fresh()).permissions.has("exams.approve")).toBe(true);
    // A grant that has not started yet does nothing.
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({ permission: "notices.manage" }),
      new Date(now + 3_600_000),
    );
    expect((await fresh()).permissions.has("notices.manage")).toBe(false);
  });

  it("a grant on one record never widens to the module", async () => {
    const { id: g1 } = await createGuardian(handle.db, ctx.owner!, {
      fullName: "Grant Target",
      phone: "98765 11111",
    });
    const { id: g2 } = await createGuardian(handle.db, ctx.owner!, {
      fullName: "Other Guardian",
      phone: "98765 22222",
    });
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({
        permission: "guardians.manage",
        resourceType: "guardian",
        resourceId: g1,
      }),
    );
    const teacher = await fresh();
    expect(teacher.permissions.has("guardians.manage")).toBe(false);
    expect(can(teacher, "guardians.manage")).toBe(false);
    expect(canOnResource(teacher, "guardians.manage", "guardian", g1)).toBe(
      true,
    );
    expect(canOnResource(teacher, "guardians.manage", "guardian", g2)).toBe(
      false,
    );
    expect(canOnResource(teacher, "guardians.read", "guardian", g1)).toBe(
      false,
    );
    // A record of another institute cannot be named.
    await expect(
      grantPermission(
        handle.db,
        ctx.betaOwner!,
        grant({
          membershipId: ctx.betaOwner!.membershipId,
          resourceType: "guardian",
          resourceId: g1,
        }),
      ),
    ).rejects.toMatchObject({ reason: "grantee" });
  });

  it("refuses what must never be lent, and anyone but the owner", async () => {
    for (const permission of [
      "roles.manage",
      "staff.manage",
      "portal.admin.access",
    ])
      await expect(
        grantPermission(handle.db, ctx.owner!, grant({ permission })),
      ).rejects.toMatchObject({ reason: "permission" });
    await expect(
      grantPermission(
        handle.db,
        ctx.owner!,
        grant({ membershipId: ctx.parent!.membershipId }),
      ),
    ).rejects.toMatchObject({ reason: "grantee" });
    await expect(
      grantPermission(
        handle.db,
        ctx.owner!,
        grant({ membershipId: ctx.owner!.membershipId }),
      ),
    ).rejects.toMatchObject({ reason: "grantee" });
    await expect(
      grantPermission(handle.db, ctx.owner!, grant({ days: 31 })),
    ).rejects.toMatchObject({ name: "ZodError" });
    await expect(
      grantPermission(handle.db, ctx.principal!, grant()),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    // The database holds the 30-day limit and the revoke-once rule on its own.
    const [row] = await sql<{ id: string }>(
      "select id from permission_grants limit 1",
    );
    await expect(
      sql("delete from permission_grants where id = $1", [row!.id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql(
        "update permission_grants set expires_at = expires_at + interval '60 days' where id = $1",
        [row!.id],
      ),
    ).rejects.toThrow();
  });

  it("a grant made for a task ends when the task closes or is cancelled", async () => {
    const { id: taskId } = await createTask(
      handle.db,
      ctx.owner!,
      task({ requiresReview: false }),
    );
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({ permission: "fees.collect", taskId }),
    );
    expect((await fresh()).permissions.has("fees.collect")).toBe(true);
    // A task grant must go to the task's assignee.
    await expect(
      grantPermission(
        handle.db,
        ctx.owner!,
        grant({ membershipId: ctx.principal!.membershipId, taskId }),
      ),
    ).rejects.toMatchObject({ reason: "task" });
    await completeTask(handle.db, await fresh(), taskId, "Collected the fees.");
    expect((await fresh()).permissions.has("fees.collect")).toBe(false);
    const listed = await listGrants(handle.db, ctx.owner!, { taskId });
    expect(listed).toHaveLength(1);
    expect(listed[0]!.live).toBe(false);

    const second = await createTask(handle.db, ctx.owner!, task());
    await grantPermission(
      handle.db,
      ctx.owner!,
      grant({ permission: "fees.collect", taskId: second.id }),
    );
    await cancelTask(handle.db, ctx.owner!, second.id);
    expect((await fresh()).permissions.has("fees.collect")).toBe(false);
  });
});

// ---------------------------------------------------------------- 27B

describe("approvals and fee-structure changes (27B)", () => {
  const terms = (amount: string) => ({
    name: "Monthly tuition",
    amount,
    scheduleKind: "recurring" as const,
    intervalMonths: 1,
    dueDay: 5,
  });
  const amountOf = async (id: string) =>
    Number(
      (
        await sql<{ a: string }>(
          "select amount_paise::text as a from fee_structures where id = $1",
          [id],
        )
      )[0]!.a,
    );

  beforeAll(async () => {
    const program = (
      await createProgram(handle.db, ctx.owner!, {
        code: "coaching",
        name: "Coaching",
        academicModel: "coaching",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(handle.db, ctx.owner!, {
        branchId: ids.north!,
        programId: program,
      })
    ).id;
    for (const key of ["fs1", "fs2"])
      ids[key] = (
        await createFeeStructure(handle.db, ctx.owner!, {
          feeHeadId: (
            await createFeeHead(handle.db, ctx.owner!, {
              name: `Tuition ${key}`,
            })
          ).id,
          branchProgramId: pair,
          ...terms("1000"),
          name: `Tuition ${key}`,
        })
      ).id;
    ctx.accountant = await contextOf(ids.accountant!, ids.alpha!);
  });

  it("without a policy the owner-only rule stands: the owner changes directly, a proposer cannot", async () => {
    await updateFeeStructure(handle.db, ctx.owner!, ids.fs1!, {
      ...terms("1100"),
      name: "Tuition fs1",
    });
    expect(await amountOf(ids.fs1!)).toBe(110000);
    await expect(
      changeFeeStructure(handle.db, ctx.accountant!, ids.fs1!, {
        ...terms("900"),
        name: "Tuition fs1",
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });

  it("with a policy a change is blocked until someone else approves it; the requester cannot approve", async () => {
    await saveApprovalPolicy(handle.db, ctx.owner!, {
      action: "fee_structure.update",
      active: true,
      allowSelfApproval: false,
    });
    await expect(
      updateFeeStructure(handle.db, ctx.owner!, ids.fs1!, {
        ...terms("1200"),
        name: "Tuition fs1",
      }),
    ).rejects.toMatchObject({ name: "ApprovalRequiredError" });

    const result = await changeFeeStructure(
      handle.db,
      ctx.accountant!,
      ids.fs1!,
      {
        ...terms("1250"),
        name: "Tuition fs1",
        reason: "New session rates",
      },
    );
    expect(result.status).toBe("pending");
    expect(await amountOf(ids.fs1!)).toBe(110000);
    await expect(
      changeFeeStructure(handle.db, ctx.accountant!, ids.fs1!, {
        ...terms("1300"),
        name: "Tuition fs1",
      }),
    ).rejects.toMatchObject({ reason: "pending_exists" });
    const requestId = (result as { requestId: string }).requestId;
    await expect(
      decideApproval(handle.db, ctx.accountant!, requestId, "approve"),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });

    await decideApproval(
      handle.db,
      ctx.owner!,
      requestId,
      "approve",
      "Agreed.",
    );
    expect(await amountOf(ids.fs1!)).toBe(125000);
    const [updated] = await sql<{ v: Record<string, unknown> }>(
      "select new_values as v from audit_logs where action = 'fee_structure.updated' and resource_id = $1 order by created_at desc limit 1",
      [ids.fs1],
    );
    expect(updated!.v.approvalRequestId).toBe(requestId);
    await expect(
      decideApproval(handle.db, ctx.owner!, requestId, "reject"),
    ).rejects.toMatchObject({ reason: "state" });
    await expect(
      sql("update approval_requests set decision_note = 'x' where id = $1", [
        requestId,
      ]),
    ).rejects.toThrow(/approved approval request cannot change/);
    expect(
      (await listApprovals(handle.db, ctx.accountant!)).map((r) => r.id),
    ).toContain(requestId);
  });

  it("self-approval is refused by the engine and by the database, unless the policy allows it", async () => {
    const own = await changeFeeStructure(handle.db, ctx.owner!, ids.fs2!, {
      ...terms("1500"),
      name: "Tuition fs2",
    });
    expect(own.status).toBe("pending");
    const ownId = (own as { requestId: string }).requestId;
    await expect(
      decideApproval(handle.db, ctx.owner!, ownId, "approve"),
    ).rejects.toMatchObject({ reason: "self" });
    await expect(
      sql(
        "update approval_requests set status = 'approved', decided_by_user_id = requested_by_user_id, decided_at = now() where id = $1",
        [ownId],
      ),
    ).rejects.toMatchObject({ constraint: "approval_requests_not_self" });
    expect(await amountOf(ids.fs2!)).toBe(100000);
    await cancelApproval(handle.db, ctx.owner!, ownId);

    await saveApprovalPolicy(handle.db, ctx.owner!, {
      action: "fee_structure.update",
      active: true,
      allowSelfApproval: true,
    });
    const applied = await changeFeeStructure(handle.db, ctx.owner!, ids.fs2!, {
      ...terms("1500"),
      name: "Tuition fs2",
    });
    expect(applied.status).toBe("applied");
    expect(await amountOf(ids.fs2!)).toBe(150000);
    const [row] = await sql<{ self_approved: boolean; status: string }>(
      "select self_approved, status from approval_requests where id = $1",
      [(applied as { requestId: string }).requestId],
    );
    expect(row).toEqual({ self_approved: true, status: "approved" });
    await saveApprovalPolicy(handle.db, ctx.owner!, {
      action: "fee_structure.update",
      active: true,
      allowSelfApproval: false,
    });
  });

  it("a rejection changes nothing; every step is audited", async () => {
    const r = await changeFeeStructure(handle.db, ctx.accountant!, ids.fs2!, {
      ...terms("2000"),
      name: "Tuition fs2",
    });
    const id = (r as { requestId: string }).requestId;
    await decideApproval(handle.db, ctx.owner!, id, "reject", "Too high.");
    expect(await amountOf(ids.fs2!)).toBe(150000);
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_type = 'approval_request' and resource_id = $1 order by created_at",
      [id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "approval.requested",
      "approval.rejected",
    ]);
  });

  it("a temporary grant to propose covers only its structure; the policy is per institute", async () => {
    await grantPermission(handle.db, ctx.owner!, {
      membershipId: ctx.teacher!.membershipId,
      permission: "fees.propose",
      days: 1,
      reason: "Draft the new rates",
      resourceType: "fee_structure",
      resourceId: ids.fs1!,
      taskId: "",
    });
    const teacher = await contextOf(ids.teacher!, ids.alpha!);
    expect(
      (
        await changeFeeStructure(handle.db, teacher, ids.fs1!, {
          ...terms("1260"),
          name: "Tuition fs1",
        })
      ).status,
    ).toBe("pending");
    await expect(
      changeFeeStructure(handle.db, teacher, ids.fs2!, {
        ...terms("1260"),
        name: "Tuition fs2",
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    // Another institute without a policy: its owner is not blocked, and sees none of these requests.
    expect(await listApprovals(handle.db, ctx.betaOwner!)).toEqual([]);
    await expect(
      saveApprovalPolicy(handle.db, ctx.accountant!, {
        action: "fee_structure.update",
        active: false,
        allowSelfApproval: false,
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });
});
