import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  getControlDb,
  getDb,
  setRequestScopeResolver,
  withAllTenants,
  type TenantScope,
} from "@/lib/db";
import {
  currentInstituteDatabase,
  findInstituteDatabase,
  setInstituteDatabaseResolver,
} from "@/lib/db/institutes";
import { planTenantLookup } from "./host";
import { getEnv } from "@/lib/env";
import { createDrizzleTenantRepository } from "./repository";
import { createTenantService } from "./service";
import type { TenantConfig, TenantResult } from "./types";

/**
 * Next.js glue (server components, layouts, route handlers only).
 *
 * The tenant is derived from the Host header alone. Do not add other inputs here: a header, cookie
 * or query value chosen by the browser must never select a tenant (ADR-0003).
 */
export const getCurrentTenantResult = cache(async (): Promise<TenantResult> => {
  // Read the header OUTSIDE the try/catch: during a static build headers() throws Next.js's
  // internal "this route is dynamic" signal, which must propagate and not be reported as an outage.
  const host = (await headers()).get("host");
  try {
    const env = getEnv();
    // One database per institute (ADR-0086): a host with no active institute database opens no connection.
    if (
      env.DATABASE_MODE === "per_institute" &&
      !(currentInstituteDatabase() ?? (await requestDatabase()))
    )
      return { ok: false, reason: "not_found" };
    const service = createTenantService(
      createDrizzleTenantRepository(getDb()),
      {
        appEnv: env.APP_ENV,
        defaultTenantSlug: env.DEFAULT_TENANT_SLUG,
        superAdminHost: env.SUPER_ADMIN_HOST,
      },
    );
    // Finding the institute reads only `tenants`, before any scope exists.
    const result = await withAllTenants(() => service.getByHost(host));
    if (
      !result.ok &&
      result.reason === "not_found" &&
      (env.APP_ENV === "local" || env.APP_ENV === "test")
    ) {
      // Developer hint only (never shown to visitors, never logged outside local/test).
      console.warn(
        `[tenancy] No tenant for host "${host ?? ""}". Run npm run db:seed and set DEFAULT_TENANT_SLUG in .env.local, or open http://<slug>.localhost:3000`,
      );
    }
    return result;
  } catch {
    return { ok: false, reason: "unavailable" };
  }
});

/**
 * For layouts and pages. Unknown host, suspended tenant and broken configuration all answer with a
 * plain 404 (no tenant data, no hints). A database outage throws so the error boundary shows a
 * retry page instead of a misleading "not found".
 */
export async function requireTenant(): Promise<TenantConfig> {
  const result = await getCurrentTenantResult();
  if (result.ok) return result.config;
  if (result.reason === "unavailable") {
    throw new Error("Institute configuration is temporarily unavailable.");
  }
  notFound();
}

/**
 * The row-level security scope of a request (ADR-0085): the institute its host resolves to, or nothing (an unknown
 * or suspended host sees no institute's rows). Outside a request (scripts, tests): null. Kept per host for 30
 * seconds, so route handlers, where React's cache does not apply, do not look it up on every query.
 */
const HOST_SCOPE_MS = 30_000;
const hostScopes = new Map<string, { scope: TenantScope | null; at: number }>();

async function requestScope(): Promise<TenantScope | null> {
  let host: string | null;
  try {
    host = (await headers()).get("host");
  } catch (error) {
    if (error instanceof Error && /outside a request scope/.test(error.message))
      return null;
    throw error;
  }
  const key = (host ?? "").toLowerCase();
  const hit = hostScopes.get(key);
  if (hit && Date.now() - hit.at < HOST_SCOPE_MS) return hit.scope;
  const result = await getCurrentTenantResult();
  if (!result.ok && result.reason === "unavailable") return null;
  const scope: TenantScope | null = result.ok
    ? { kind: "tenant", tenantId: result.config.id }
    : null;
  if (hostScopes.size > 1000) hostScopes.clear();
  hostScopes.set(key, { scope, at: Date.now() });
  return scope;
}

setRequestScopeResolver(requestScope);

/**
 * One database per institute (ADR-0086): the database of the request's host, from the control database's registry,
 * or null (unknown or suspended institute, or outside a request): then no connection is opened at all.
 */
const hostDatabases = new Map<string, { name: string | null; at: number }>();

async function requestDatabase(): Promise<string | null> {
  let host: string | null;
  try {
    host = (await headers()).get("host");
  } catch (error) {
    if (error instanceof Error && /outside a request scope/.test(error.message))
      return null;
    throw error;
  }
  const key = (host ?? "").toLowerCase();
  const hit = hostDatabases.get(key);
  if (hit && Date.now() - hit.at < HOST_SCOPE_MS) return hit.name;
  const env = getEnv();
  const lookup = planTenantLookup(host, {
    appEnv: env.APP_ENV,
    defaultTenantSlug: env.DEFAULT_TENANT_SLUG,
    superAdminHost: env.SUPER_ADMIN_HOST,
  });
  const row = lookup
    ? await findInstituteDatabase(getControlDb(), lookup)
    : null;
  if (hostDatabases.size > 1000) hostDatabases.clear();
  hostDatabases.set(key, { name: row?.databaseName ?? null, at: Date.now() });
  return row?.databaseName ?? null;
}

setInstituteDatabaseResolver(requestDatabase);
