import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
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
    const service = createTenantService(
      createDrizzleTenantRepository(getDb()),
      { appEnv: env.APP_ENV, defaultTenantSlug: env.DEFAULT_TENANT_SLUG },
    );
    const result = await service.getByHost(host);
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
