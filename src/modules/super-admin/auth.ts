import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { and, eq, ne } from "drizzle-orm";
import { getControlDb, schema, type Database } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { RATE_LIMITS } from "@/modules/identity-access/auth";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "@/modules/identity-access/password-policy";
import { clientIp } from "@/modules/identity-access/security-alerts";
import { writeProviderAudit } from "./audit";

/**
 * The provider's sign-in (Phase 80, ADR-0092): a second Better Auth instance with its own tables, cookie, secret and
 * address, in the control database. Nothing is shared with institute accounts.
 *
 * - Accounts are made only by `npm run provider:user`. No sign-up, no password reset by email.
 * - Two-step sign-in cannot be switched off or skipped ("trust this device" is refused). Until it is set up, a session
 *   opens only the set-up page (`requireProvider`).
 * - A completed sign-in ends the account's other sessions. A session lasts 12 hours and is not extended.
 */
export const PROVIDER_AUTH_PATH = "/api/super/auth";
export const PROVIDER_COOKIE_PREFIX = "institute-os-provider";
const SESSION_SECONDS = 60 * 60 * 12;

/** The only endpoints that exist here; everything else Better Auth offers is refused. */
export const PROVIDER_AUTH_ENDPOINTS = [
  "/sign-in/email",
  "/sign-out",
  "/get-session",
  "/two-factor/enable",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/two-factor/generate-backup-codes",
] as const;

/** Endpoints written to the provider's audit log. */
const AUDITED: Record<string, string> = {
  "/sign-in/email": "auth.password",
  "/two-factor/verify-totp": "auth.code",
  "/two-factor/verify-backup-code": "auth.backup_code",
  "/two-factor/enable": "auth.two_step_setup",
  "/two-factor/generate-backup-codes": "auth.new_backup_codes",
  "/sign-out": "auth.sign_out",
};

export type ProviderAuthConfig = {
  db: Database;
  /** The deployment's AUTH_SECRET; this instance uses a key derived from it, so the two never accept each other's. */
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
};

export function createProviderAuth(config: ProviderAuthConfig) {
  const { db } = config;
  return betterAuth({
    appName: "Institute OS super admin",
    secret: createHmac("sha256", config.secret)
      .update("provider-auth")
      .digest("base64url"),
    baseURL: config.baseURL,
    basePath: PROVIDER_AUTH_PATH,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.providerUsers,
        session: schema.providerSessions,
        account: schema.providerAccounts,
        verification: schema.providerVerifications,
        rateLimit: schema.providerRateLimits,
        twoFactor: schema.providerTwoFactors,
      },
    }),
    plugins: [
      twoFactor({
        issuer: "Institute OS super admin",
        skipVerificationOnEnable: false,
        backupCodeOptions: { amount: 10, length: 10 },
      }),
    ],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!(PROVIDER_AUTH_ENDPOINTS as readonly string[]).includes(ctx.path))
          throw new APIError("NOT_FOUND");
        if ((ctx.body as { trustDevice?: unknown } | undefined)?.trustDevice)
          throw new APIError("BAD_REQUEST");
      }),
      after: createAuthMiddleware(async (ctx) => {
        const action = AUDITED[ctx.path];
        if (!action) return;
        const failed = isAPIError(ctx.context.returned);
        const typed = (ctx.body as { email?: unknown } | undefined)?.email;
        const session = ctx.context.newSession ?? ctx.context.session;
        let user: { id: string; email: string } | null = session?.user ?? null;
        if (!user && typeof typed === "string")
          user = await findProvider(db, typed);
        await writeProviderAudit(db, {
          providerUserId: user?.id ?? null,
          // An address that is no account is not kept: people type passwords into the wrong box.
          actor: user?.email ?? "unknown",
          action,
          outcome: failed ? "failed" : "done",
          ipAddress: clientIp(ctx.request?.headers ?? ctx.headers),
        });
        if (
          !failed &&
          session &&
          (ctx.path === "/two-factor/verify-totp" ||
            ctx.path === "/two-factor/verify-backup-code")
        )
          await db
            .delete(schema.providerSessions)
            .where(
              and(
                eq(schema.providerSessions.userId, session.user.id),
                ne(schema.providerSessions.token, session.session.token),
              ),
            );
      }),
    },
    session: { expiresIn: SESSION_SECONDS, disableSessionRefresh: true },
    advanced: {
      disableCSRFCheck: false,
      disableOriginCheck: false,
      cookiePrefix: PROVIDER_COOKIE_PREFIX,
      database: { generateId: "uuid" },
      useSecureCookies: config.baseURL.startsWith("https://"),
      defaultCookieAttributes: { httpOnly: true, sameSite: "strict" },
    },
    trustedOrigins: config.trustedOrigins,
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": RATE_LIMITS.signIn,
        "/two-factor/verify-totp": RATE_LIMITS.verifyCode,
        "/two-factor/verify-backup-code": RATE_LIMITS.verifyCode,
      },
    },
  });
}

export type ProviderAuth = ReturnType<typeof createProviderAuth>;

async function findProvider(db: Database, email: string) {
  const [row] = await db
    .select({
      id: schema.providerUsers.id,
      email: schema.providerUsers.email,
    })
    .from(schema.providerUsers)
    .where(eq(schema.providerUsers.email, email.trim().toLowerCase()));
  return row ?? null;
}

const holder = globalThis as unknown as { __providerAuth?: ProviderAuth };

/** The running app's instance. Only after `isSuperAdminRequest()`: without SUPER_ADMIN_HOST there is none. */
export function getProviderAuth(): ProviderAuth {
  if (!holder.__providerAuth) {
    const env = getEnv();
    if (!env.AUTH_SECRET || !env.SUPER_ADMIN_HOST)
      throw new Error("SUPER_ADMIN_HOST and AUTH_SECRET must be set.");
    const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
    holder.__providerAuth = createProviderAuth({
      db: getControlDb(),
      secret: env.AUTH_SECRET,
      baseURL: isLocal
        ? `http://${env.SUPER_ADMIN_HOST}:3000`
        : `https://${env.SUPER_ADMIN_HOST}`,
      trustedOrigins: isLocal ? [`http://${env.SUPER_ADMIN_HOST}:*`] : [],
    });
  }
  return holder.__providerAuth;
}
