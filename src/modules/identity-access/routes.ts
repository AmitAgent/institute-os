/**
 * Which URL paths need a signed-in user. One place, secure by default (README §31.2, §32.6).
 *
 * - Portal pages (/admin, /parent, /student) redirect anonymous visitors to the sign-in page.
 * - Every /api/* path is PRIVATE unless it is listed in PUBLIC_API_PREFIXES. A later phase that adds a
 *   deliberately public endpoint (for example the admission enquiry form in Phase 09) must add its prefix
 *   here, with a rate limit, in the same change.
 *
 * The middleware only checks that a session cookie is PRESENT (it cannot reach the database). Real
 * validation happens in server code: `requirePermission()` (session, institute membership and permission)
 * in the portal layouts, pages and server actions, and `requireApiPermission()` / `requireApiMember()` in route handlers. A forged cookie therefore passes the middleware but never reaches any data.
 */
export const PROTECTED_PAGE_PREFIXES = ["/admin", "/parent", "/student"];
/**
 * /api/cron and /api/webhooks (Phase 25, ADR-0032) carry no session: the cron route proves itself with CRON_SECRET and
 * the webhook with the provider's HMAC signature, both checked in constant time before anything is read.
 */
/**
 * /api/health (Phase 58, ADR-0063) is for uptime checks: anonymous callers get only "ok" without touching the
 * database; the detailed check needs the CRON_SECRET bearer.
 */
export const PUBLIC_API_PREFIXES = [
  "/api/auth",
  "/api/cron",
  "/api/webhooks",
  "/api/health",
  // The render worker (ADR-0044) has no session: every route checks WORKER_TOKEN first (`workerRefusal`).
  "/api/worker",
  // Development storage only: a signed, expiring link, as a bucket would have. Always 404 with real storage.
  "/api/storage",
  // Caddy's question before it gets a certificate (ADR-0099): answers only a direct call on the server itself.
  "/api/tls",
  // The provider's own sign-in (Phase 80): answers only on SUPER_ADMIN_HOST; it has its own cookie and session.
  "/api/super/auth",
];

/** Where a signed-in user without access to this institute or page is sent. Not a protected path. */
export const NO_ACCESS_PATH = "/no-access";

export type PathKind =
  "dev" | "protected-page" | "private-api" | "public-api" | "open";

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function classifyPath(rawPathname: string): PathKind {
  // Collapse duplicate slashes and a trailing slash so "//admin" and "/admin/" cannot slip past.
  const pathname = rawPathname.replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1");
  if (hasPrefix(pathname, "/dev")) return "dev";
  if (PROTECTED_PAGE_PREFIXES.some((p) => hasPrefix(pathname, p)))
    return "protected-page";
  if (hasPrefix(pathname, "/api")) {
    return PUBLIC_API_PREFIXES.some((p) => hasPrefix(pathname, p))
      ? "public-api"
      : "private-api";
  }
  return "open";
}

/**
 * Better Auth session cookie names: plain on http (local development), "__Secure-" prefixed on https.
 * Checked here instead of importing the library's helper, which pulls a JWT library into the edge bundle.
 */
export const SESSION_COOKIE_NAMES = [
  "better-auth.session_token",
  "__Secure-better-auth.session_token",
] as const;

export function hasSessionCookie(
  read: (name: string) => string | undefined,
): boolean {
  return SESSION_COOKIE_NAMES.some((name) => Boolean(read(name)?.trim()));
}
