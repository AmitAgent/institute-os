import { and, eq, inArray, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { OWNER_ROLE_KEY } from "./role-templates";

/**
 * TRUSTED-CALLER layer (ADR-0005). These functions change memberships and role assignments and write the
 * audit row, but they do NOT check permissions. They exist for setup scripts (`create-owner`,
 * `manage-access`) that run on the operator's own machine, and for the checked wrappers in `memberships.ts`.
 * Application code under `src/app` must never import this file (a test enforces it): it must go through
 * `memberships.ts`, which requires an AccessContext and the right permission.
 *
 * Every function takes the tenant id from its caller and is scoped by it in every query. A tenant must
 * always keep at least one active owner (`LastOwnerError`).
 */
export type Actor = {
  userId: string | null;
  source: "app" | "script";
  requestId?: string | undefined;
};

export class MembershipNotFoundError extends Error {
  constructor() {
    super("No active membership found for this user in this institute.");
    this.name = "MembershipNotFoundError";
  }
}
export class RoleNotFoundError extends Error {
  constructor() {
    super("Role not found in this institute.");
    this.name = "RoleNotFoundError";
  }
}
export class LastOwnerError extends Error {
  constructor() {
    super(
      "An institute must keep at least one active owner. Add another owner first.",
    );
    this.name = "LastOwnerError";
  }
}

export class BranchNotFoundError extends Error {
  constructor() {
    super("One or more branches were not found, or are archived.");
    this.name = "BranchNotFoundError";
  }
}
export class EmptyBranchScopeError extends Error {
  constructor() {
    super(
      "Choose at least one branch, or give access to all branches instead.",
    );
    this.name = "EmptyBranchScopeError";
  }
}
export class OwnerBranchScopeError extends Error {
  constructor() {
    super(
      "The institute owner always has access to every branch. Remove the owner role before limiting this person to particular branches.",
    );
    this.name = "OwnerBranchScopeError";
  }
}

const audit = (actor: Actor) => ({
  actorUserId: actor.userId,
  source: actor.source,
  requestId: actor.requestId ?? null,
});

export async function grantMembershipUnchecked(
  db: Database,
  input: { tenantId: string; userId: string; reason?: string | undefined },
  actor: Actor,
): Promise<{
  membershipId: string;
  change: "created" | "reactivated" | "none";
}> {
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.tenantMemberships)
      .values({
        tenantId: input.tenantId,
        userId: input.userId,
        grantedByUserId: actor.userId,
      })
      .onConflictDoNothing({
        target: [
          schema.tenantMemberships.tenantId,
          schema.tenantMemberships.userId,
        ],
      })
      .returning({ id: schema.tenantMemberships.id });
    if (created) {
      await writeAuditLog(tx, {
        ...audit(actor),
        tenantId: input.tenantId,
        action: "membership.granted",
        resourceType: "membership",
        resourceId: created.id,
        newValues: { userId: input.userId, status: "active" },
        reason: input.reason ?? null,
      });
      return { membershipId: created.id, change: "created" as const };
    }

    const [existing] = await tx
      .select()
      .from(schema.tenantMemberships)
      .where(membershipOf(input.tenantId, input.userId))
      .for("update");
    if (!existing) throw new MembershipNotFoundError();
    if (existing.status === "active") {
      return { membershipId: existing.id, change: "none" as const };
    }
    await tx
      .update(schema.tenantMemberships)
      .set({
        status: "active",
        revokedAt: null,
        revokedByUserId: null,
        grantedByUserId: actor.userId,
      })
      .where(eq(schema.tenantMemberships.id, existing.id));
    await writeAuditLog(tx, {
      ...audit(actor),
      tenantId: input.tenantId,
      action: "membership.reactivated",
      resourceType: "membership",
      resourceId: existing.id,
      previousValues: { status: "revoked" },
      newValues: { userId: input.userId, status: "active" },
      reason: input.reason ?? null,
    });
    return { membershipId: existing.id, change: "reactivated" as const };
  });
}

export async function revokeMembershipUnchecked(
  db: Database,
  input: { tenantId: string; userId: string; reason?: string | undefined },
  actor: Actor,
): Promise<{ membershipId: string; change: "revoked" | "none" }> {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select()
      .from(schema.tenantMemberships)
      .where(membershipOf(input.tenantId, input.userId))
      .for("update");
    if (!membership) throw new MembershipNotFoundError();
    if (membership.status === "revoked") {
      return { membershipId: membership.id, change: "none" as const };
    }
    await assertNotLastOwner(tx, input.tenantId, membership.id);
    await tx
      .update(schema.tenantMemberships)
      .set({
        status: "revoked",
        revokedAt: new Date(),
        revokedByUserId: actor.userId,
      })
      .where(eq(schema.tenantMemberships.id, membership.id));
    await writeAuditLog(tx, {
      ...audit(actor),
      tenantId: input.tenantId,
      action: "membership.revoked",
      resourceType: "membership",
      resourceId: membership.id,
      previousValues: { status: "active" },
      newValues: { userId: input.userId, status: "revoked" },
      reason: input.reason ?? null,
    });
    return { membershipId: membership.id, change: "revoked" as const };
  });
}

export async function assignRoleUnchecked(
  db: Database,
  input: {
    tenantId: string;
    userId: string;
    roleKey: string;
    reason?: string | undefined;
  },
  actor: Actor,
): Promise<{ change: "assigned" | "none" }> {
  return db.transaction(async (tx) => {
    const membership = await activeMembership(tx, input.tenantId, input.userId);
    const role = await roleByKey(tx, input.tenantId, input.roleKey);
    // The owner sees every branch (Phase 07). Refuse to make a branch-limited person an owner.
    if (role.key === OWNER_ROLE_KEY && membership.branchScope !== "all") {
      throw new OwnerBranchScopeError();
    }
    const [created] = await tx
      .insert(schema.userRoleAssignments)
      .values({
        tenantId: input.tenantId,
        membershipId: membership.id,
        roleId: role.id,
        assignedByUserId: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: schema.userRoleAssignments.id });
    if (!created) return { change: "none" as const };
    await writeAuditLog(tx, {
      ...audit(actor),
      tenantId: input.tenantId,
      action: "role.assigned",
      resourceType: "membership",
      resourceId: membership.id,
      newValues: { userId: input.userId, role: input.roleKey },
      reason: input.reason ?? null,
    });
    return { change: "assigned" as const };
  });
}

export async function unassignRoleUnchecked(
  db: Database,
  input: {
    tenantId: string;
    userId: string;
    roleKey: string;
    reason?: string | undefined;
  },
  actor: Actor,
): Promise<{ change: "removed" | "none" }> {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select()
      .from(schema.tenantMemberships)
      .where(membershipOf(input.tenantId, input.userId))
      .for("update");
    if (!membership) throw new MembershipNotFoundError();
    const role = await roleByKey(tx, input.tenantId, input.roleKey, true);
    if (role.key === OWNER_ROLE_KEY) {
      await assertNotLastOwner(tx, input.tenantId, membership.id);
    }
    const removed = await tx
      .delete(schema.userRoleAssignments)
      .where(
        and(
          eq(schema.userRoleAssignments.tenantId, input.tenantId),
          eq(schema.userRoleAssignments.membershipId, membership.id),
          eq(schema.userRoleAssignments.roleId, role.id),
        ),
      )
      .returning({ id: schema.userRoleAssignments.id });
    if (removed.length === 0) return { change: "none" as const };
    await writeAuditLog(tx, {
      ...audit(actor),
      tenantId: input.tenantId,
      action: "role.unassigned",
      resourceType: "membership",
      resourceId: membership.id,
      previousValues: { userId: input.userId, role: input.roleKey },
      reason: input.reason ?? null,
    });
    return { change: "removed" as const };
  });
}

/**
 * Limit a membership to particular branches, or give it all of them again (`branchIds: null`). Replaces the
 * whole list in one transaction and records the previous and new scope. The owner can never be limited.
 */
export async function setBranchScopeUnchecked(
  db: Database,
  input: {
    tenantId: string;
    userId: string;
    /** `null` = every branch. Otherwise the only branches this person may work in. */
    branchIds: readonly string[] | null;
    reason?: string | undefined;
  },
  actor: Actor,
): Promise<{ change: "limited" | "all" | "none" }> {
  const wanted = input.branchIds ? [...new Set(input.branchIds)] : null;
  if (wanted && wanted.length === 0) throw new EmptyBranchScopeError();
  return db.transaction(async (tx) => {
    const membership = await activeMembership(tx, input.tenantId, input.userId);

    if (wanted) {
      const [ownerRole] = await tx
        .select({ id: schema.userRoleAssignments.id })
        .from(schema.userRoleAssignments)
        .innerJoin(
          schema.roles,
          and(
            eq(schema.roles.id, schema.userRoleAssignments.roleId),
            eq(schema.roles.tenantId, schema.userRoleAssignments.tenantId),
          ),
        )
        .where(
          and(
            eq(schema.userRoleAssignments.tenantId, input.tenantId),
            eq(schema.userRoleAssignments.membershipId, membership.id),
            eq(schema.roles.key, OWNER_ROLE_KEY),
          ),
        );
      if (ownerRole) throw new OwnerBranchScopeError();

      const found = await tx
        .select({ id: schema.branches.id })
        .from(schema.branches)
        .where(
          and(
            eq(schema.branches.tenantId, input.tenantId),
            inArray(schema.branches.id, wanted),
            isNull(schema.branches.archivedAt),
          ),
        );
      if (found.length !== wanted.length) throw new BranchNotFoundError();
    }

    const currentRows = await tx
      .select({ branchId: schema.branchPermissions.branchId })
      .from(schema.branchPermissions)
      .where(
        and(
          eq(schema.branchPermissions.tenantId, input.tenantId),
          eq(schema.branchPermissions.membershipId, membership.id),
        ),
      );
    const currentIds = currentRows.map((r) => r.branchId).sort();
    const previousScope = membership.branchScope === "all" ? "all" : "limited";
    const nextScope = wanted ? "limited" : "all";
    const nextIds = wanted ? [...wanted].sort() : [];
    const unchanged =
      previousScope === nextScope &&
      (nextScope === "all" ||
        (currentIds.length === nextIds.length &&
          currentIds.every((id, i) => id === nextIds[i])));
    if (unchanged) return { change: "none" as const };

    await tx
      .delete(schema.branchPermissions)
      .where(
        and(
          eq(schema.branchPermissions.tenantId, input.tenantId),
          eq(schema.branchPermissions.membershipId, membership.id),
        ),
      );
    if (wanted) {
      await tx.insert(schema.branchPermissions).values(
        wanted.map((branchId) => ({
          tenantId: input.tenantId,
          membershipId: membership.id,
          branchId,
        })),
      );
    }
    await tx
      .update(schema.tenantMemberships)
      .set({ branchScope: nextScope })
      .where(eq(schema.tenantMemberships.id, membership.id));
    await writeAuditLog(tx, {
      ...audit(actor),
      tenantId: input.tenantId,
      action: "membership.branch_scope_changed",
      resourceType: "membership",
      resourceId: membership.id,
      previousValues: { scope: previousScope, branchIds: currentIds },
      newValues: { scope: nextScope, branchIds: nextIds },
      reason: input.reason ?? null,
    });
    return { change: wanted ? ("limited" as const) : ("all" as const) };
  });
}

/** Everyone with access, for the operator CLI. Tenant-scoped. */
export async function listMembers(db: Database, tenantId: string) {
  const members = await db
    .select({
      email: schema.users.email,
      name: schema.users.name,
      status: schema.tenantMemberships.status,
      branchScope: schema.tenantMemberships.branchScope,
      roleKey: schema.roles.key,
    })
    .from(schema.tenantMemberships)
    .innerJoin(
      schema.users,
      eq(schema.users.id, schema.tenantMemberships.userId),
    )
    .leftJoin(
      schema.userRoleAssignments,
      and(
        eq(
          schema.userRoleAssignments.membershipId,
          schema.tenantMemberships.id,
        ),
        eq(
          schema.userRoleAssignments.tenantId,
          schema.tenantMemberships.tenantId,
        ),
      ),
    )
    .leftJoin(
      schema.roles,
      and(
        eq(schema.roles.id, schema.userRoleAssignments.roleId),
        eq(schema.roles.tenantId, schema.userRoleAssignments.tenantId),
      ),
    )
    .where(eq(schema.tenantMemberships.tenantId, tenantId))
    .orderBy(schema.users.email);
  const byEmail = new Map<
    string,
    {
      email: string;
      name: string;
      status: string;
      branchScope: string;
      roles: string[];
    }
  >();
  for (const m of members) {
    const row = byEmail.get(m.email) ?? {
      email: m.email,
      name: m.name,
      status: m.status,
      branchScope: m.branchScope,
      roles: [],
    };
    if (m.roleKey) row.roles.push(m.roleKey);
    byEmail.set(m.email, row);
  }
  return [...byEmail.values()];
}

const membershipOf = (tenantId: string, userId: string) =>
  and(
    eq(schema.tenantMemberships.tenantId, tenantId),
    eq(schema.tenantMemberships.userId, userId),
  );

async function activeMembership(
  tx: DbTransaction,
  tenantId: string,
  userId: string,
) {
  const [membership] = await tx
    .select()
    .from(schema.tenantMemberships)
    .where(
      and(
        membershipOf(tenantId, userId),
        eq(schema.tenantMemberships.status, "active"),
      ),
    )
    .for("update");
  if (!membership) throw new MembershipNotFoundError();
  return membership;
}

async function roleByKey(
  tx: DbTransaction,
  tenantId: string,
  key: string,
  includeArchived = false,
) {
  const [role] = await tx
    .select()
    .from(schema.roles)
    .where(and(eq(schema.roles.tenantId, tenantId), eq(schema.roles.key, key)));
  if (!role || (!includeArchived && role.archivedAt)) {
    throw new RoleNotFoundError();
  }
  return role;
}

/**
 * Locks every active owner membership of the tenant, then refuses if `membershipId` is the only one.
 * Called before anything that could remove an owner's access, so two concurrent removals cannot both pass.
 */
async function assertNotLastOwner(
  tx: DbTransaction,
  tenantId: string,
  membershipId: string,
): Promise<void> {
  const owners = await tx
    .select({ id: schema.tenantMemberships.id })
    .from(schema.userRoleAssignments)
    .innerJoin(
      schema.roles,
      and(
        eq(schema.roles.id, schema.userRoleAssignments.roleId),
        eq(schema.roles.tenantId, schema.userRoleAssignments.tenantId),
      ),
    )
    .innerJoin(
      schema.tenantMemberships,
      and(
        eq(
          schema.tenantMemberships.id,
          schema.userRoleAssignments.membershipId,
        ),
        eq(
          schema.tenantMemberships.tenantId,
          schema.userRoleAssignments.tenantId,
        ),
      ),
    )
    .where(
      and(
        eq(schema.userRoleAssignments.tenantId, tenantId),
        eq(schema.roles.key, OWNER_ROLE_KEY),
        eq(schema.tenantMemberships.status, "active"),
      ),
    )
    .for("update", { of: schema.tenantMemberships });
  const ids = new Set(owners.map((o) => o.id));
  if (ids.size === 1 && ids.has(membershipId)) throw new LastOwnerError();
}

/**
 * First-owner setup used by `npm run create-owner`: membership plus the owner role, in one call.
 * Idempotent. Trusted callers only.
 */
export async function bootstrapOwnerUnchecked(
  db: Database,
  input: { tenantId: string; userId: string },
  actor: Actor,
): Promise<{
  membership: "created" | "reactivated" | "none";
  role: "assigned" | "none";
}> {
  const membership = await grantMembershipUnchecked(db, input, actor);
  const role = await assignRoleUnchecked(
    db,
    { ...input, roleKey: OWNER_ROLE_KEY },
    actor,
  );
  return { membership: membership.change, role: role.change };
}
