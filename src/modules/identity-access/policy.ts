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
  /** Which branches this membership may work in (Phase 07, ADR-0006). Loaded from the database per request. */
  branchScope: BranchScope;
  /** Correlation id for audit rows. Optional. */
  requestId?: string;
  /**
   * Temporary grants limited to one record (Phase 27A.2, ADR-0034). They are NOT in `permissions`, so no ordinary
   * check sees them; only `canOnResource` does. Live grants only (expiry and revocation checked when loaded).
   */
  resourceGrants?: ReadonlyArray<ResourceGrant>;
};

export type ResourceGrant = {
  permission: PermissionKey;
  resourceType: string;
  resourceId: string;
};

/**
 * `all`: every branch of the institute. `limited`: only these branch ids. A limited scope with no ids reaches
 * no branch at all (fail closed). Built only by `loadAccessContext` from `tenant_memberships.branch_scope`
 * and `branch_permissions`; never from anything the browser sends.
 */
export type BranchScope =
  { kind: "all" } | { kind: "limited"; branchIds: ReadonlySet<string> };

/**
 * Where a permission applies.
 *
 * - `tenant`: the permission itself, anywhere in the institute. A branch-limited person still passes this
 *   check (so they can open the page), and the code behind the page must then show only their branches.
 * - `branch`: the permission AND access to that one branch.
 *
 * Any other shape is denied (fail closed). There is no program scope yet.
 */
export type PermissionScope =
  { type: "tenant" } | { type: "branch"; branchId: string };
export const TENANT_SCOPE: PermissionScope = { type: "tenant" };

/** May this person work in this branch? True for everyone with `all` scope, else only for listed branches. */
export function canAccessBranch(
  context: AccessContext,
  branchId: string,
): boolean {
  const scope = context.branchScope;
  if (scope.kind === "all") return true;
  if (scope.kind === "limited") return scope.branchIds.has(branchId);
  return false;
}

/** True when the person is not limited to particular branches. Institute-wide configuration needs this. */
export function hasAllBranches(context: AccessContext): boolean {
  return context.branchScope.kind === "all";
}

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
  if (!isPermissionKey(permission)) return false;
  if (!context.permissions.has(permission)) return false;
  switch (scope.type) {
    case "tenant":
      return true;
    case "branch":
      return canAccessBranch(context, scope.branchId);
    default:
      return false;
  }
}

/**
 * The permission everywhere (`can`), or a live temporary grant of it on exactly this record (Phase 27A.2). Only code
 * that names the record calls this; a record grant never widens to the whole module.
 */
export function canOnResource(
  context: AccessContext,
  permission: PermissionKey,
  resourceType: string,
  resourceId: string,
): boolean {
  if (can(context, permission)) return true;
  return (context.resourceGrants ?? []).some(
    (g) =>
      g.permission === permission &&
      g.resourceType === resourceType &&
      g.resourceId === resourceId,
  );
}

export function assertCan(
  context: AccessContext,
  permission: PermissionKey,
  scope: PermissionScope = TENANT_SCOPE,
): void {
  if (!can(context, permission, scope)) throw new AccessDeniedError();
}

/**
 * For institute-wide configuration (creating a branch, offering a program at a branch): the permission AND
 * not being limited to particular branches. A branch-limited person can read their own branch but never
 * reshape the institute.
 */
export function assertCanAcrossAllBranches(
  context: AccessContext,
  permission: PermissionKey,
): void {
  assertCan(context, permission);
  if (!hasAllBranches(context)) throw new AccessDeniedError();
}
