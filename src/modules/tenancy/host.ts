/**
 * Maps a request host to a tenant lookup. Pure functions, no I/O (ADR-0003).
 * The only inputs are the Host header and server configuration. Nothing the browser can choose
 * freely (query string, cookies, custom headers, request body) ever selects a tenant.
 */

const HOST_LABEL = "[a-z0-9]([a-z0-9-]*[a-z0-9])?";
const HOSTNAME = new RegExp(`^${HOST_LABEL}(\\.${HOST_LABEL})*$`);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Lowercases, removes the port, a trailing dot and one leading "www.".
 * Returns null for anything that is not a plain hostname (userinfo, paths, spaces, ...).
 */
export function normalizeHost(
  rawHost: string | null | undefined,
): string | null {
  if (!rawHost) return null;
  let host = rawHost.trim().toLowerCase();
  if (host.length === 0 || host.length > 255) return null;

  if (host.startsWith("[")) {
    // IPv6 literal such as [::1]:3000
    const end = host.indexOf("]");
    if (end === -1) return null;
    const inner = host.slice(1, end);
    const rest = host.slice(end + 1);
    if (rest !== "" && !/^:\d{1,5}$/.test(rest)) return null;
    return inner === "::1" ? "::1" : null;
  }

  const colon = host.indexOf(":");
  if (colon !== -1) {
    const port = host.slice(colon + 1);
    if (!/^\d{1,5}$/.test(port)) return null;
    host = host.slice(0, colon);
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice(4);
  if (host.length === 0 || !HOSTNAME.test(host)) return null;
  return host;
}

export type TenantLookup =
  { by: "domain"; domain: string } | { by: "slug"; slug: string };

export type LookupContext = {
  appEnv: string;
  /** Development convenience (DEFAULT_TENANT_SLUG). Ignored outside local/test. */
  defaultTenantSlug?: string | undefined;
  /** SUPER_ADMIN_HOST (Phase 80): the provider's site. It never belongs to an institute, even if one claims it. */
  superAdminHost?: string | undefined;
};

/** Is this request for the provider's own site (Phase 80, ADR-0092)? False whenever SUPER_ADMIN_HOST is not set. */
export function isSuperAdminHost(
  rawHost: string | null | undefined,
  superAdminHost: string | undefined,
): boolean {
  const wanted = normalizeHost(superAdminHost);
  return wanted !== null && normalizeHost(rawHost) === wanted;
}

const DEV_ENVS = new Set(["local", "test"]);

/**
 * Decides how to look a tenant up for this request, or null when the host cannot belong to anyone.
 *
 * - Everywhere: a normal hostname is looked up by `tenants.primary_domain`.
 * - local/test only: localhost / 127.0.0.1 / [::1] use DEFAULT_TENANT_SLUG, and
 *   `<slug>.localhost` selects that slug (handy to try a second tenant).
 * - staging/production: no slug shortcuts, ever.
 */
export function planTenantLookup(
  rawHost: string | null | undefined,
  ctx: LookupContext,
): TenantLookup | null {
  const host = normalizeHost(rawHost);
  if (host === null) return null;
  if (isSuperAdminHost(rawHost, ctx.superAdminHost)) return null;

  if (DEV_ENVS.has(ctx.appEnv)) {
    if (LOOPBACK.has(host)) {
      const slug = ctx.defaultTenantSlug;
      return slug && SLUG.test(slug) ? { by: "slug", slug } : null;
    }
    if (host.endsWith(".localhost")) {
      const slug = host.slice(0, -".localhost".length);
      return SLUG.test(slug) ? { by: "slug", slug } : null;
    }
  }

  return { by: "domain", domain: host };
}
