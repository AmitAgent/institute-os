import { z } from "zod";
import type { Database } from "@/lib/db";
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
