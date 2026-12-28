import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  getMaintenanceStatus,
  type MaintenanceStatus,
} from "@/modules/maintenance";
import {
  contextWhenBlocked,
  maintenanceBlocks,
  MAINTENANCE_PATH,
} from "@/modules/maintenance/gate";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { resolveAccess, type AccessResult } from "./access";
import { portalHome } from "./navigation-access";
import type { PermissionKey } from "./permissions";
import {
  can,
  TENANT_SCOPE,
  type AccessContext,
  type AccessFailure,
  type PermissionScope,
} from "./policy";
import { signInUrl } from "./redirect";
import { NO_ACCESS_PATH } from "./routes";
import { getCurrentSession } from "./session";
import { SECURITY_PATH, twoFactorMissing } from "./two-factor";

/**
 * Next.js glue for authorisation (Phase 06, ADR-0005). THE way server code asks "may this request do X?".
 *
 *   Pages and layouts:   const access = await requirePermission("fees.read");
 *   Route handlers:      const result = await requireApiPermission("fees.read");
 *                        if (result instanceof Response) return result;
 *   Server actions:      first line: await requirePermission("fees.manage");
 *
 * The tenant is the one the server resolved from the Host header (ADR-0003). It is only usable when the
 * signed-in user has an ACTIVE membership in it, so a person can never reach a tenant they do not belong to
 * by changing a URL, a form field or a header. Missing session, tenant, membership or permission all deny.
 */
type SessionUser = { id: string; name: string; email: string };

type Resolved = {
  user: SessionUser | null;
  access: AccessResult;
  /** The institute's Institute OS recharge (Phase 57.1); null when there is no membership to check. */
  maintenance: MaintenanceStatus | null;
  /** Phase 56: the institute requires two-factor for this member's role and they have not set it up. */
  twoFactorMissing: boolean;
};

const blockedFor = (
  { maintenance }: Resolved,
  { permissions }: AccessContext,
  permission: PermissionKey,
) => maintenanceBlocks(maintenance?.state, permission, permissions);

function cleanRequestId(value: string | null): string {
  return value && /^[A-Za-z0-9._-]{1,100}$/.test(value) ? value : randomUUID();
}

const resolveForRequest = cache(async (): Promise<Resolved> => {
  const requestId = cleanRequestId((await headers()).get("x-request-id"));
  const session = await getCurrentSession();
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok && tenant.reason === "unavailable") {
    throw new Error("Institute configuration is temporarily unavailable.");
  }
  const found = await resolveAccess(getDb(), {
    userId: session?.user.id ?? null,
    tenantId: tenant.ok ? tenant.config.id : null,
    requestId,
  });
  const maintenance = found.ok
    ? await getMaintenanceStatus(getDb(), found.context.tenantId)
    : null;
  // While blocked, someone who teaches or arranges cover has only that part of their permissions, everywhere (ADR-0062).
  const access: AccessResult =
    found.ok && maintenance?.state === "blocked"
      ? { ok: true, context: contextWhenBlocked(found.context) }
      : found;
  const needsTwoFactor = access.ok
    ? await twoFactorMissing(getDb(), {
        tenantId: access.context.tenantId,
        membershipId: access.context.membershipId,
        twoFactorEnabled:
          (session?.user as { twoFactorEnabled?: boolean | null } | undefined)
            ?.twoFactorEnabled === true,
      })
    : false;
  const user = session
    ? {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      }
    : null;
  return { user, access, maintenance, twoFactorMissing: needsTwoFactor };
});

/** Portals stay open: the rule protects the admin site (Phase 56). */
const twoFactorBlocks = (resolved: Resolved, permission: PermissionKey) =>
  resolved.twoFactorMissing &&
  permission !== "portal.parent.access" &&
  permission !== "portal.student.access";

/** This request's institute recharge state (Phase 57.1), or null when the visitor is not a member. */
export { MAINTENANCE_PATH };

export async function getRequestMaintenance(): Promise<MaintenanceStatus | null> {
  return (await resolveForRequest()).maintenance;
}

/** For the few things behind an open permission that still wait for the recharge (ADR-0062): the AI assistant, leave types. */
export async function refuseWhileBlocked(): Promise<void> {
  if ((await getRequestMaintenance())?.state === "blocked")
    redirect(MAINTENANCE_PATH);
}

/** The signed-in person's name for the profile menu (Phase 93), already loaded for this request. */
export async function getRequestPerson(): Promise<{
  name: string;
  email: string;
} | null> {
  const { user } = await resolveForRequest();
  return user && { name: user.name, email: user.email };
}

/** For the public website's "Open my portal" (Phase 95): a path in THIS institute, or null for a visitor or non-member. */
export async function getRequestPortalHome(): Promise<string | null> {
  const { access } = await resolveForRequest();
  return access.ok ? portalHome(access.context) : null;
}

function denyPage(reason: AccessFailure, nextPath?: string): never {
  if (reason === "unauthenticated") redirect(signInUrl(nextPath));
  if (reason === "no_tenant") notFound();
  redirect(NO_ACCESS_PATH);
}

/** Pages, layouts and server actions: signed in + active membership + the named permission, or redirect. */
export async function requirePermission(
  permission: PermissionKey,
  options: { scope?: PermissionScope; nextPath?: string } = {},
): Promise<AccessContext> {
  const resolved = await resolveForRequest();
  const { access } = resolved;
  if (!access.ok) denyPage(access.reason, options.nextPath);
  if (twoFactorBlocks(resolved, permission))
    redirect(`${SECURITY_PATH}?required=1`);
  if (blockedFor(resolved, access.context, permission))
    redirect(MAINTENANCE_PATH);
  if (!can(access.context, permission, options.scope ?? TENANT_SCOPE)) {
    denyPage("forbidden");
  }
  return access.context;
}

/** Pages that only need to know the visitor belongs to this institute (no specific permission). */
export async function requireMember(
  options: { nextPath?: string } = {},
): Promise<AccessContext> {
  const { access } = await resolveForRequest();
  if (!access.ok) denyPage(access.reason, options.nextPath);
  return access.context;
}

export type ApiAccess = { access: AccessContext; user: SessionUser };

const noStore = { "Cache-Control": "no-store" };

function apiDenied(reason: AccessFailure): Response {
  if (reason === "unauthenticated") {
    return Response.json(
      { error: "unauthenticated" },
      { status: 401, headers: noStore },
    );
  }
  if (reason === "no_tenant") {
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  }
  // No membership and missing permission look the same, so nobody can probe who belongs where.
  return Response.json(
    { error: "forbidden" },
    { status: 403, headers: noStore },
  );
}

/** Route handlers: 401 / 404 / 403 JSON `Response`, or the access context and user. */
export async function requireApiPermission(
  permission: PermissionKey,
  options: { scope?: PermissionScope } = {},
): Promise<ApiAccess | Response> {
  const resolved = await resolveForRequest();
  const { user, access } = resolved;
  if (!user || !access.ok) {
    return apiDenied(access.ok ? "unauthenticated" : access.reason);
  }
  if (twoFactorBlocks(resolved, permission)) {
    return Response.json(
      { error: "two_factor_required" },
      { status: 403, headers: noStore },
    );
  }
  if (blockedFor(resolved, access.context, permission)) {
    return Response.json(
      { error: "recharge_required" },
      { status: 403, headers: noStore },
    );
  }
  if (!can(access.context, permission, options.scope ?? TENANT_SCOPE)) {
    return apiDenied("forbidden");
  }
  return { access: access.context, user };
}

/** Route handlers that only need institute membership (for example "who am I here?"). */
export async function requireApiMember(): Promise<ApiAccess | Response> {
  const { user, access } = await resolveForRequest();
  if (!user || !access.ok) {
    return apiDenied(access.ok ? "unauthenticated" : access.reason);
  }
  return { access: access.context, user };
}
