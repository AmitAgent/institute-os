import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
  revokeMembershipUnchecked,
  setBranchScopeUnchecked,
  unassignRoleUnchecked,
  type Actor,
} from "./membership-store";
import { assertCan, type AccessContext } from "./policy";

/**
 * Checked membership and role services (Phase 06, ADR-0005). The ONLY way application code changes access.
 *
 * Each function needs an AccessContext, which already carries the tenant derived from the server, so
 * there is no tenant id parameter to forge. It then requires the exact permission and validates its input.
 * Revocation needs no extra step: access is read from the database on every request.
 *
 * There is no staff invitation UI yet (Phase 06 gap, README §39.1). These services are what that UI will call.
 */
const inputBase = {
  userId: z.uuid(),
  reason: z.string().trim().max(500).optional(),
};
const roleKey = z.string().regex(/^[a-z][a-z0-9_]{1,62}$/);

const grantSchema = z.object(inputBase);
const branchScopeSchema = z.object({
  ...inputBase,
  /** null = every branch; otherwise the only branches this person may work in. */
  branchIds: z.array(z.uuid()).min(1).max(100).nullable(),
});
const roleSchema = z.object({ ...inputBase, roleKey });

const actorOf = (context: AccessContext): Actor => ({
  userId: context.userId,
  source: "app",
  requestId: context.requestId,
});

export async function grantMembership(
  db: Database,
  context: AccessContext,
  input: z.input<typeof grantSchema>,
) {
  assertCan(context, "staff.manage");
  const data = grantSchema.parse(input);
  return grantMembershipUnchecked(
    db,
    { tenantId: context.tenantId, ...data },
    actorOf(context),
  );
}

export async function revokeMembership(
  db: Database,
  context: AccessContext,
  input: z.input<typeof grantSchema>,
) {
  assertCan(context, "staff.manage");
  const data = grantSchema.parse(input);
  return revokeMembershipUnchecked(
    db,
    { tenantId: context.tenantId, ...data },
    actorOf(context),
  );
}

export async function assignRole(
  db: Database,
  context: AccessContext,
  input: z.input<typeof roleSchema>,
) {
  assertCan(context, "roles.manage");
  const data = roleSchema.parse(input);
  return assignRoleUnchecked(
    db,
    { tenantId: context.tenantId, ...data },
    actorOf(context),
  );
}

export async function unassignRole(
  db: Database,
  context: AccessContext,
  input: z.input<typeof roleSchema>,
) {
  assertCan(context, "roles.manage");
  const data = roleSchema.parse(input);
  return unassignRoleUnchecked(
    db,
    { tenantId: context.tenantId, ...data },
    actorOf(context),
  );
}

/** Limit someone to particular branches, or give them every branch again. Owner-only (`staff.manage`). */
export async function setBranchScope(
  db: Database,
  context: AccessContext,
  input: z.input<typeof branchScopeSchema>,
) {
  assertCan(context, "staff.manage");
  const data = branchScopeSchema.parse(input);
  return setBranchScopeUnchecked(
    db,
    { tenantId: context.tenantId, ...data },
    actorOf(context),
  );
}

/** The role that carries only `portal.parent.access` (role templates). */
export const PARENT_ROLE_KEY = "parent";

/**
 * Parent-portal membership (Phase 19A.1, ADR-0024), for `guardians.portal` holders. Gives the user an active
 * membership of this institute with the `parent` role. A REVOKED membership is never reactivated here, because it
 * may still carry old staff roles: the caller gets `{ status: "removed" }` and must refuse.
 */
export async function grantParentPortalMembership(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<
  { status: "granted"; membershipId: string } | { status: "removed" }
> {
  assertCan(context, "guardians.portal");
  const id = z.uuid().parse(userId);
  const [existing] = await db
    .select({ status: schema.tenantMemberships.status })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, context.tenantId),
        eq(schema.tenantMemberships.userId, id),
      ),
    );
  if (existing && existing.status !== "active") return { status: "removed" };
  const input = { tenantId: context.tenantId, userId: id };
  const { membershipId } = await grantMembershipUnchecked(
    db,
    input,
    actorOf(context),
  );
  await assignRoleUnchecked(
    db,
    { ...input, roleKey: PARENT_ROLE_KEY },
    actorOf(context),
  );
  return { status: "granted", membershipId };
}

/**
 * Removes the `parent` role from a membership of this institute; if no role is left, the membership is revoked.
 * Other roles (a teacher who is also a parent) are kept.
 */
export async function removeParentPortalMembership(
  db: Database,
  context: AccessContext,
  membershipId: string,
): Promise<void> {
  assertCan(context, "guardians.portal");
  const id = z.uuid().parse(membershipId);
  const [membership] = await db
    .select({ userId: schema.tenantMemberships.userId })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, context.tenantId),
        eq(schema.tenantMemberships.id, id),
      ),
    );
  if (!membership) return;
  const input = { tenantId: context.tenantId, userId: membership.userId };
  await unassignRoleUnchecked(
    db,
    { ...input, roleKey: PARENT_ROLE_KEY },
    actorOf(context),
  );
  const [left] = await db
    .select({ n: count() })
    .from(schema.userRoleAssignments)
    .where(
      and(
        eq(schema.userRoleAssignments.tenantId, context.tenantId),
        eq(schema.userRoleAssignments.membershipId, id),
      ),
    );
  if ((left?.n ?? 0) === 0) {
    await revokeMembershipUnchecked(db, input, actorOf(context));
  }
}

/** The role that carries only `portal.student.access` (role templates). */
export const STUDENT_ROLE_KEY = "student";

/**
 * Student-portal membership (Phase 47, ADR-0055), for `students.portal` holders: an active membership of this
 * institute with the `student` role. Like the parent one, a REVOKED membership is never reactivated.
 */
export async function grantStudentPortalMembership(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<
  { status: "granted"; membershipId: string } | { status: "removed" }
> {
  assertCan(context, "students.portal");
  const id = z.uuid().parse(userId);
  const [existing] = await db
    .select({ status: schema.tenantMemberships.status })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, context.tenantId),
        eq(schema.tenantMemberships.userId, id),
      ),
    );
  if (existing && existing.status !== "active") return { status: "removed" };
  const input = { tenantId: context.tenantId, userId: id };
  const { membershipId } = await grantMembershipUnchecked(
    db,
    input,
    actorOf(context),
  );
  await assignRoleUnchecked(
    db,
    { ...input, roleKey: STUDENT_ROLE_KEY },
    actorOf(context),
  );
  return { status: "granted", membershipId };
}

/** Removes the `student` role; if no role is left, the membership is revoked. */
export async function removeStudentPortalMembership(
  db: Database,
  context: AccessContext,
  membershipId: string,
): Promise<void> {
  assertCan(context, "students.portal");
  const id = z.uuid().parse(membershipId);
  const [membership] = await db
    .select({ userId: schema.tenantMemberships.userId })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, context.tenantId),
        eq(schema.tenantMemberships.id, id),
      ),
    );
  if (!membership) return;
  const input = { tenantId: context.tenantId, userId: membership.userId };
  await unassignRoleUnchecked(
    db,
    { ...input, roleKey: STUDENT_ROLE_KEY },
    actorOf(context),
  );
  const [left] = await db
    .select({ n: count() })
    .from(schema.userRoleAssignments)
    .where(
      and(
        eq(schema.userRoleAssignments.tenantId, context.tenantId),
        eq(schema.userRoleAssignments.membershipId, id),
      ),
    );
  if ((left?.n ?? 0) === 0) {
    await revokeMembershipUnchecked(db, input, actorOf(context));
  }
}
