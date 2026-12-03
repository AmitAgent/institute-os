import { isPermissionKey, type PermissionKey } from "./permissions";

/**
 * Pure access rules (no database, no Next.js). ADR-0005.
 *
 * An AccessContext exists only for a signed-in user with an ACTIVE membership in the tenant the request
 * belongs to. `tenantId` inside it comes from the server (host lookup + membership row), never from the
 * request body or URL, and no function here accepts a tenant id from the caller.
 */
export type AccessContext = {
  userId: string;
  tenantId: string;
  membershipId: string;
  permissions: ReadonlySet<PermissionKey>;
  /** Correlation id for audit rows. Optional. */
  requestId?: string;
};

/**
 * Where a permission applies. Phase 07 adds branch and program scope behind this same type.
 * Until then ONLY tenant scope can be granted, so any narrower scope is denied (fail closed).
 */
export type PermissionScope = { type: "tenant" };
export const TENANT_SCOPE: PermissionScope = { type: "tenant" };

export type AccessFailure =
  "unauthenticated" | "no_tenant" | "no_membership" | "forbidden";

export class AccessDeniedError extends Error {
  readonly reason: AccessFailure;
  constructor(reason: AccessFailure = "forbidden") {
    super("You do not have permission to do this.");
    this.name = "AccessDeniedError";
    this.reason = reason;
  }
}

/** Deny by default: true only when the key is a known permission the context holds, at a supported scope. */
export function can(
  context: AccessContext,
  permission: PermissionKey,
  scope: PermissionScope = TENANT_SCOPE,
): boolean {
  if (scope.type !== "tenant") return false;
  if (!isPermissionKey(permission)) return false;
  return context.permissions.has(permission);
}

export function assertCan(
  context: AccessContext,
  permission: PermissionKey,
  scope: PermissionScope = TENANT_SCOPE,
): void {
  if (!can(context, permission, scope)) throw new AccessDeniedError();
}
