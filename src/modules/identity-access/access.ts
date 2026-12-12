import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { isPermissionKey, type PermissionKey } from "./permissions";
import type {
  AccessContext,
  AccessFailure,
  BranchScope,
  ResourceGrant,
} from "./policy";

/**
 * Builds the access context for one request: who (session user), where (the tenant the server resolved
 * from the Host header) and what (permissions of ACTIVE roles on an ACTIVE membership). ADR-0005.
 *
 * It is read from the database on every request, so revoking a membership, removing a role or archiving a
 * role takes effect on the very next request. Nothing is cached across requests.
 *
 * Temporary grants (Phase 27A.2, ADR-0034) are added here too, only while started, not expired and not revoked, so
 * expiry and revocation apply on the next request. A grant without a record joins `permissions`; a grant on one record
 * goes to `resourceGrants` only. Permanent roles are read exactly as before.
 */
export type AccessResult =
  { ok: true; context: AccessContext } | { ok: false; reason: AccessFailure };

export async function loadAccessContext(
  db: Database,
  input: { userId: string; tenantId: string; requestId?: string },
): Promise<AccessContext | null> {
  const [membership] = await db
    .select({
      id: schema.tenantMemberships.id,
      branchScope: schema.tenantMemberships.branchScope,
    })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, input.tenantId),
        eq(schema.tenantMemberships.userId, input.userId),
        eq(schema.tenantMemberships.status, "active"),
      ),
    )
    .limit(1);
  if (!membership) return null;

  const rows = await db
    .selectDistinct({ key: schema.permissions.key })
    .from(schema.userRoleAssignments)
    .innerJoin(
      schema.roles,
      and(
        eq(schema.roles.id, schema.userRoleAssignments.roleId),
        eq(schema.roles.tenantId, schema.userRoleAssignments.tenantId),
        isNull(schema.roles.archivedAt),
      ),
    )
    .innerJoin(
      schema.rolePermissions,
      and(
        eq(schema.rolePermissions.roleId, schema.roles.id),
        eq(schema.rolePermissions.tenantId, schema.roles.tenantId),
      ),
    )
    .innerJoin(
      schema.permissions,
      eq(schema.permissions.id, schema.rolePermissions.permissionId),
    )
    .where(
      and(
        eq(schema.userRoleAssignments.membershipId, membership.id),
        eq(schema.userRoleAssignments.tenantId, input.tenantId),
      ),
    );

  const branchScope = await loadBranchScope(db, {
    tenantId: input.tenantId,
    membershipId: membership.id,
    scope: membership.branchScope,
  });

  // Keys the code no longer knows are ignored: deny by default.
  const permissions = new Set<PermissionKey>(
    rows.map((r) => r.key).filter(isPermissionKey),
  );
  const resourceGrants: ResourceGrant[] = [];
  const g = schema.permissionGrants;
  const grants = await db
    .select({
      key: schema.permissions.key,
      resourceType: g.resourceType,
      resourceId: g.resourceId,
    })
    .from(g)
    .innerJoin(schema.permissions, eq(schema.permissions.id, g.permissionId))
    .where(
      and(
        eq(g.tenantId, input.tenantId),
        eq(g.membershipId, membership.id),
        isNull(g.revokedAt),
        lte(g.startsAt, sql`now()`),
        gt(g.expiresAt, sql`now()`),
      ),
    );
  for (const grant of grants) {
    if (!isPermissionKey(grant.key)) continue;
    if (grant.resourceType && grant.resourceId)
      resourceGrants.push({
        permission: grant.key,
        resourceType: grant.resourceType,
        resourceId: grant.resourceId,
      });
    else permissions.add(grant.key);
  }
  return {
    userId: input.userId,
    tenantId: input.tenantId,
    membershipId: membership.id,
    permissions,
    branchScope,
    ...(resourceGrants.length > 0 ? { resourceGrants } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
  };
}

export async function resolveAccess(
  db: Database,
  input: {
    userId: string | null;
    tenantId: string | null;
    requestId?: string;
  },
): Promise<AccessResult> {
  if (!input.userId) return { ok: false, reason: "unauthenticated" };
  if (!input.tenantId) return { ok: false, reason: "no_tenant" };
  const context = await loadAccessContext(db, {
    userId: input.userId,
    tenantId: input.tenantId,
    ...(input.requestId ? { requestId: input.requestId } : {}),
  });
  return context
    ? { ok: true, context }
    : { ok: false, reason: "no_membership" };
}

/**
 * `all` unless the membership is explicitly `limited`. Anything else in the column is treated as limited
 * with no branches (fail closed), although a CHECK constraint keeps other values out.
 */
async function loadBranchScope(
  db: Database,
  input: { tenantId: string; membershipId: string; scope: string },
): Promise<BranchScope> {
  if (input.scope === "all") return { kind: "all" };
  const rows = await db
    .select({ branchId: schema.branchPermissions.branchId })
    .from(schema.branchPermissions)
    .where(
      and(
        eq(schema.branchPermissions.tenantId, input.tenantId),
        eq(schema.branchPermissions.membershipId, input.membershipId),
      ),
    );
  return {
    kind: "limited",
    branchIds: new Set(rows.map((r) => r.branchId)),
  };
}
