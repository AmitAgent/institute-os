import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema, type Database } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { createMailerForEnv, type Mailer } from "./mailer";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password-policy";

/**
 * Authentication (Phase 05, ADR-0004). Better Auth with the Drizzle adapter, email + password only.
 *
 * Deliberate settings:
 * - Self sign-up is OFF. The first owner is created by `npm run create-owner`; later staff are invited
 *   in Phase 06.
 * - Passwords are hashed with the library's scrypt implementation; plain passwords are never stored or logged.
 * - Cookies: HTTP-only, SameSite=Lax, Secure whenever the public URL is https. State-changing requests
 *   are rejected unless their Origin is a trusted tenant origin (the library's CSRF defence).
 * - Reset tokens are single use, expire after one hour, and all sessions are revoked after a reset.
 * - Sign-in and reset endpoints are throttled per client IP, counters kept in PostgreSQL.
 */

export type AuthConfig = {
  db: Database;
  secret: string;
  baseURL: string;
  appEnv: string;
  mailer: Mailer;
  /** Origins (scheme + host) of every active tenant domain. Loaded per request, never taken from the browser. */
  loadTenantOrigins: () => Promise<string[]>;
};

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
export const RESET_TOKEN_TTL_SECONDS = 60 * 60;

export const RATE_LIMITS = {
  signIn: { window: 300, max: 10 },
  requestReset: { window: 3600, max: 5 },
  resetPassword: { window: 900, max: 10 },
} as const;

export function createAuth(config: AuthConfig) {
  const { db, secret, baseURL, appEnv, mailer, loadTenantOrigins } = config;
  const isLocal = appEnv === "local" || appEnv === "test";
  return betterAuth({
    appName: "Institute OS",
    secret,
    baseURL,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
        rateLimit: schema.rateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await mailer.sendPasswordReset({
          to: user.email,
          name: user.name,
          resetUrl: url,
        });
      },
    },
    session: {
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      // Stated explicitly so the CSRF/origin protections never depend on the library's environment
      // detection (it switches them off by default under test runners).
      disableCSRFCheck: false,
      disableOriginCheck: false,
      database: { generateId: "uuid" },
      useSecureCookies: baseURL.startsWith("https://"),
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
    trustedOrigins: async () => {
      const origins = new Set<string>([new URL(baseURL).origin]);
      for (const origin of await loadTenantOrigins()) origins.add(origin);
      if (isLocal) {
        origins.add("http://localhost:*");
        origins.add("http://127.0.0.1:*");
        origins.add("http://*.localhost:*");
      }
      return [...origins];
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": RATE_LIMITS.signIn,
        "/request-password-reset": RATE_LIMITS.requestReset,
        "/reset-password": RATE_LIMITS.resetPassword,
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Active tenant domains, as origins. Short in-process cache: domains change rarely. */
export function createTenantOriginLoader(db: Database, ttlMs = 30_000) {
  let cache: { at: number; origins: string[] } | undefined;
  return async () => {
    if (cache && Date.now() - cache.at < ttlMs) return cache.origins;
    const rows = await db
      .select({ domain: schema.tenants.primaryDomain })
      .from(schema.tenants)
      .where(
        and(
          eq(schema.tenants.status, "active"),
          isNull(schema.tenants.archivedAt),
          isNotNull(schema.tenants.primaryDomain),
        ),
      );
    const origins = rows.flatMap(({ domain }) =>
      domain ? [`https://${domain}`, `https://www.${domain}`] : [],
    );
    cache = { at: Date.now(), origins };
    return origins;
  };
}

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

const globalForAuth = globalThis as unknown as { __instituteOsAuth?: Auth };

/** The shared instance for the running app. Lazy so builds and unrelated tests never need AUTH_SECRET. */
export function getAuth(): Auth {
  if (!globalForAuth.__instituteOsAuth) {
    const env = getEnv();
    if (!env.AUTH_SECRET) {
      throw new AuthConfigError(
        "AUTH_SECRET is not set. Add a value of at least 32 characters to .env.local (openssl rand -base64 32).",
      );
    }
    const db = getDb();
    globalForAuth.__instituteOsAuth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createMailerForEnv(env.APP_ENV),
      loadTenantOrigins: createTenantOriginLoader(db),
    });
  }
  return globalForAuth.__instituteOsAuth;
}
