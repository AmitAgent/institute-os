import { and, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { isPermissionKey, type PermissionKey } from "./permissions";
import type { AccessContext, AccessFailure } from "./policy";

/**
 * Builds the access context for one request: who (session user), where (the tenant the server resolved
 * from the Host header) and what (permissions of ACTIVE roles on an ACTIVE membership). ADR-0005.
 *
 * It is read from the database on every request, so revoking a membership, removing a role or archiving a
 * role takes effect on the very next request. Nothing is cached across requests.
 */
export type AccessResult =
  { ok: true; context: AccessContext } | { ok: false; reason: AccessFailure };

export async function loadAccessContext(
  db: Database,
  input: { userId: string; tenantId: string; requestId?: string },
): Promise<AccessContext | null> {
  const [membership] = await db
    .select({ id: schema.tenantMemberships.id })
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

  // Keys the code no longer knows are ignored: deny by default.
  const permissions = new Set<PermissionKey>(
    rows.map((r) => r.key).filter(isPermissionKey),
  );
  return {
    userId: input.userId,
    tenantId: input.tenantId,
    membershipId: membership.id,
    permissions,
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
