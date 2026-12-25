import { z } from "zod";

/**
 * Server-side environment validation.
 *
 * Validation is lazy (call `getEnv()` where needed) so that `next build` and CI steps
 * that do not touch the database do not require DATABASE_URL.
 * Error messages never include values, because DATABASE_URL contains a password.
 */

const postgresUrl = z
  .string()
  .min(1, "is required")
  .refine((value) => /^postgres(ql)?:\/\//.test(value), {
    message: "must start with postgresql:// or postgres://",
  });

const booleanFlag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

/** A price in US dollars such as "0.20" or "15". */
const usdPrice = z
  .string()
  .regex(/^\d{1,4}(\.\d{1,6})?$/, "must be a price in US dollars, like 0.20")
  .transform(Number);

/** 32 bytes, base64. */
const tokenKey = z
  .string()
  .refine(
    (v) =>
      /^[A-Za-z0-9+/]{43}=$/.test(v) && Buffer.from(v, "base64").length === 32,
    "must be 32 random bytes, base64 encoded (openssl rand -base64 32)",
  );

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", ""]);

/** The user name in a PostgreSQL URL, or "" when it has none. */
export function databaseUser(url: string): string {
  try {
    return decodeURIComponent(new URL(url).username);
  } catch {
    return "";
  }
}

/**
 * Phase 54: a database on this machine (localhost or a Unix socket) may go without TLS; any other host needs
 * `sslmode=verify-full`, which checks both the encryption and the server's certificate and name.
 */
export function databaseUrlIsSafe(url: string): boolean {
  const query = new URLSearchParams(url.split("?")[1] ?? "");
  // A Unix socket (postgresql://user@/db?host=/var/run/postgresql) never leaves the machine.
  if (query.get("host")?.startsWith("/")) return true;
  if (query.get("sslmode") === "verify-full") return true;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

const serverEnvSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    /** Which deployment this process belongs to. Controls safety guards. */
    APP_ENV: z
      .enum(["local", "test", "staging", "production"])
      .default("local"),
    DATABASE_URL: postgresUrl,
    /**
     * The `migrator` role's URL (Phase 54, ADR-0083), used only by `npm run db:migrate`. Required for migrations in
     * staging and production, where DATABASE_URL is the `app_rw` role that cannot change the schema. Never set it in
     * the running app's environment.
     */
    MIGRATION_DATABASE_URL: postgresUrl.optional(),
    /** Explicit opt-in to seed a non-local (shared development) database. Never honoured in production. */
    SEED_ALLOW_NON_LOCAL: booleanFlag,
    /**
     * Development convenience: which tenant localhost serves (docs/decisions/0003-tenant-resolution.md).
     * Only honoured when APP_ENV is local or test; setting it in staging/production is a startup error.
     */
    DEFAULT_TENANT_SLUG: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug")
      .optional(),
    /**
     * Secret used to sign session cookies and tokens (Phase 05, ADR-0004). At least 32 characters.
     * Generate with `openssl rand -base64 32`. Optional here so `next build` and CI steps that never
     * touch authentication do not need it; `getAuthConfig()` fails with a clear error when it is missing.
     */
    AUTH_SECRET: z
      .string()
      .min(32, "must be at least 32 characters (openssl rand -base64 32)")
      .optional(),
    /** Public URL of this deployment, e.g. https://institute.example.in. Required in staging/production. */
    AUTH_BASE_URL: z.url().optional(),
    /**
     * Private file storage (Phase 23A.1, ADR-0030). `mock` keeps files in memory (development and tests only);
     * `s3` uses an S3-compatible private bucket (e.g. Cloudflare R2) with the S3_* settings below.
     */
    STORAGE_DRIVER: z.enum(["mock", "s3"]).default("mock"),
    S3_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1).default("auto"),
    S3_BUCKET: z.string().min(3).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /**
     * Shared secret for POST /api/cron/jobs (Phase 25A.1, ADR-0032): the host's cron sends it as a bearer token. At
     * least 32 characters. Unset: the route answers 404 and no background job runs.
     */
    CRON_SECRET: z
      .string()
      .min(32, "must be at least 32 characters (openssl rand -base64 32)")
      .optional(),
    /**
     * Shared secret of the Shorts render worker (Phase 37, ADR-0044): it calls /api/worker/* with it as a bearer token.
     * At least 32 characters and different from CRON_SECRET. Unset: the worker routes answer 404.
     */
    WORKER_TOKEN: z
      .string()
      .min(32, "must be at least 32 characters (openssl rand -base64 32)")
      .optional(),
    /**
     * WhatsApp receipts (Phase 25, ADR-0032). `off` (default) sends nothing; `mock` keeps messages in memory (local and
     * test only); `cloud` uses the WhatsApp Cloud API with the settings below. Never commit real values.
     */
    WHATSAPP_DRIVER: z.enum(["off", "mock", "cloud"]).default("off"),
    WHATSAPP_API_VERSION: z
      .string()
      .regex(/^v\d{1,3}\.\d$/, "must look like v21.0")
      .default("v21.0"),
    /**
     * Notification email (Phase 26B, ADR-0033). `off` (default) sends nothing and deliveries say so; `mock` keeps mail in
     * memory (local and test only). A real provider is chosen later (docs/development/notifications.md).
     */
    EMAIL_DRIVER: z.enum(["off", "mock"]).default("off"),
    /**
     * Sign-in email: password reset and new-account links (ADR-0099). `off` (default) sends nothing on servers and prints
     * the link locally; `resend` sends from AUTH_EMAIL_FROM, an address on a domain verified at Resend. Separate from
     * EMAIL_DRIVER, so messages to parents can never use up the daily limit a reset needs.
     */
    AUTH_EMAIL_DRIVER: z.enum(["off", "resend"]).default("off"),
    AUTH_EMAIL_FROM: z
      .email("must be a plain address like no-reply@mail.example.in")
      .optional(),
    RESEND_API_KEY: z
      .string()
      .regex(/^re_\w{10,}$/, "must be a Resend API key (re_...)")
      .optional(),
    RESEND_BASE_URL: z.url().default("https://api.resend.com"),
    /**
     * AI CarryON text model (Phase 29B, ADR-0036). `off` (default) makes no AI call; `mock` answers in memory (local and
     * test only); `grok` uses xAI with the settings below. Paid service: every call is billed and counted against the
     * institute's AI budget at the prices given here. Never commit a real key.
     */
    /**
     * Where institutes pay the Institute OS maintenance charge (Phase 57, ADR-0062): shown on the owner's
     * Maintenance page. Optional; without it the page asks the owner to contact the provider.
     */
    MAINTENANCE_UPI_ID: z
      .string()
      .regex(
        /^[A-Za-z0-9.\-_]{2,256}@[A-Za-z]{2,64}$/,
        "must be a UPI id like name@bank",
      )
      .optional(),
    MAINTENANCE_PAYEE_NAME: z.string().trim().min(1).max(100).optional(),
    /**
     * Phase 55 (ADR-0086). `single` (default): every institute in DATABASE_URL. `per_institute`: DATABASE_URL is the
     * control database (which institute lives in which database); each institute has its own database and a role that
     * can connect only to it, whose password is derived from INSTITUTE_DB_PASSWORD_KEY.
     */
    DATABASE_MODE: z.enum(["single", "per_institute"]).default("single"),
    INSTITUTE_DB_PASSWORD_KEY: z
      .string()
      .min(32, "must be at least 32 characters")
      .optional(),
    /** Open institute pools at most; the least recently used is closed first. */
    INSTITUTE_POOL_LIMIT: z.coerce.number().int().min(1).max(500).default(20),
    /**
     * Online payment of the recharge (ADR-0084), into the PROVIDER's Razorpay account (not an institute's fee keys).
     * `off` (default) shows only the UPI details; `mock` is local and test only.
     */
    MAINTENANCE_PAYMENT_DRIVER: z
      .enum(["off", "mock", "razorpay"])
      .default("off"),
    MAINTENANCE_RAZORPAY_KEY_ID: z
      .string()
      .regex(/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/, "must be a Razorpay key id")
      .optional(),
    MAINTENANCE_RAZORPAY_KEY_SECRET: z.string().min(10).optional(),
    MAINTENANCE_RAZORPAY_WEBHOOK_SECRET: z.string().min(10).optional(),
    /** The approved WhatsApp template for the recharge reminder: {{1}} institute, {{2}} last day, {{3}} days left. */
    MAINTENANCE_REMINDER_TEMPLATE: z
      .string()
      .regex(/^[a-z0-9_]{1,100}$/)
      .default("institute_os_recharge_reminder"),
    /** The provider's own WhatsApp number for those reminders (Phase 79): never used for an institute's messages. */
    MAINTENANCE_WHATSAPP_ACCESS_TOKEN: z.string().min(20).optional(),
    MAINTENANCE_WHATSAPP_PHONE_NUMBER_ID: z
      .string()
      .regex(/^\d{5,30}$/, "must be digits")
      .optional(),
    /**
     * The provider's own site (Phase 80, ADR-0092): a host name that belongs to no institute, e.g. admin.example.in
     * (locally super.localhost). Not set: there is no super admin site at all.
     */
    SUPER_ADMIN_HOST: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/,
        "must be a host name without https://, port or www., e.g. admin.example.in",
      )
      .optional(),
    /**
     * Encrypts each institute's own WhatsApp, AI and payment accounts (Phase 79, ADR-0091): 32 random bytes, base64
     * (openssl rand -base64 32). To rotate: move the old value to INSTITUTE_SECRETS_KEY_PREVIOUS, set a new one, run
     * `npm run service-accounts -- --reseal`, then remove the previous key.
     */
    INSTITUTE_SECRETS_KEY: tokenKey.optional(),
    INSTITUTE_SECRETS_KEY_PREVIOUS: tokenKey.optional(),
    AI_TEXT_DRIVER: z.enum(["off", "mock", "grok"]).default("off"),
    XAI_MODEL: z
      .string()
      .regex(/^[A-Za-z0-9._/-]{1,100}$/, "must be a model name")
      .optional(),
    XAI_BASE_URL: z.url().default("https://api.x.ai/v1"),
    XAI_REASONING_EFFORT: z.enum(["none", "low", "medium", "high"]).optional(),
    /** The provider's current price per million tokens in US dollars (check xAI's pricing page; it changes). */
    XAI_INPUT_USD_PER_MTOK: usdPrice.optional(),
    XAI_OUTPUT_USD_PER_MTOK: usdPrice.optional(),
    /**
     * YouTube channel connection (Phase 30, ADR-0037). `off` (default) connects nothing; `mock` fakes Google in memory
     * (local and test only); `google` uses the OAuth client below. The redirect URI to register in Google Cloud is
     * https://<institute host>/api/carryon/youtube/callback for every institute host.
     */
    YOUTUBE_DRIVER: z.enum(["off", "mock", "google"]).default("off"),
    GOOGLE_OAUTH_CLIENT_ID: z
      .string()
      .regex(
        /^[\w.-]+\.apps\.googleusercontent\.com$/,
        "must be a Google OAuth client id",
      )
      .optional(),
    GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(10).optional(),
    /**
     * Encrypts stored YouTube tokens: 32 random bytes, base64 (openssl rand -base64 32). Required unless YOUTUBE_DRIVER
     * is off. To rotate: move the old value to CARRYON_TOKEN_KEY_PREVIOUS, set a new one, and remove the previous key
     * once every channel has been refreshed (or reconnected). Losing the key means reconnecting every channel.
     */
    CARRYON_TOKEN_KEY: tokenKey.optional(),
    CARRYON_TOKEN_KEY_PREVIOUS: tokenKey.optional(),
    /**
     * Online fee payment (Phase 49, ADR-0057). `off` (default) offers no online payment; `mock` pays in memory (local
     * and test only); `razorpay` uses the keys below. Start with `rzp_test_` keys; `rzp_live_` keys also need
     * PAYMENT_GATEWAY_LIVE=true. Never commit real values.
     */
    PAYMENT_GATEWAY_DRIVER: z.enum(["off", "mock", "razorpay"]).default("off"),
    PAYMENT_GATEWAY_LIVE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
  })
  .superRefine((value, ctx) => {
    if (
      value.PAYMENT_GATEWAY_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    )
      ctx.addIssue({
        code: "custom",
        path: ["PAYMENT_GATEWAY_DRIVER"],
        message:
          "must be off or razorpay when APP_ENV is staging or production",
      });
    // Phase 79 (ADR-0091): institutes' own accounts are stored encrypted with this key.
    if (
      (value.WHATSAPP_DRIVER === "cloud" ||
        value.AI_TEXT_DRIVER === "grok" ||
        value.PAYMENT_GATEWAY_DRIVER === "razorpay") &&
      value.INSTITUTE_SECRETS_KEY === undefined
    )
      ctx.addIssue({
        code: "custom",
        path: ["INSTITUTE_SECRETS_KEY"],
        message:
          "is required when WhatsApp, AI or fee payments use a real provider",
      });
    if (
      value.INSTITUTE_SECRETS_KEY_PREVIOUS !== undefined &&
      value.INSTITUTE_SECRETS_KEY_PREVIOUS === value.INSTITUTE_SECRETS_KEY
    )
      ctx.addIssue({
        code: "custom",
        path: ["INSTITUTE_SECRETS_KEY_PREVIOUS"],
        message: "must differ from INSTITUTE_SECRETS_KEY",
      });
    if (
      value.DATABASE_MODE === "per_institute" &&
      value.INSTITUTE_DB_PASSWORD_KEY === undefined
    )
      ctx.addIssue({
        code: "custom",
        path: ["INSTITUTE_DB_PASSWORD_KEY"],
        message: "is required when DATABASE_MODE is per_institute",
      });
    if (
      value.MAINTENANCE_PAYMENT_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    )
      ctx.addIssue({
        code: "custom",
        path: ["MAINTENANCE_PAYMENT_DRIVER"],
        message:
          "must be off or razorpay when APP_ENV is staging or production",
      });
    if (value.MAINTENANCE_PAYMENT_DRIVER === "razorpay") {
      for (const key of [
        "MAINTENANCE_RAZORPAY_KEY_ID",
        "MAINTENANCE_RAZORPAY_KEY_SECRET",
        "MAINTENANCE_RAZORPAY_WEBHOOK_SECRET",
      ] as const)
        if (value[key] === undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "is required when MAINTENANCE_PAYMENT_DRIVER is razorpay",
          });
      if (
        value.MAINTENANCE_RAZORPAY_KEY_ID?.startsWith("rzp_live_") &&
        !value.PAYMENT_GATEWAY_LIVE
      )
        ctx.addIssue({
          code: "custom",
          path: ["PAYMENT_GATEWAY_LIVE"],
          message: "must be true to use a live Razorpay key (test mode first)",
        });
    }
    if (value.APP_ENV === "production" || value.APP_ENV === "staging") {
      for (const key of ["DATABASE_URL", "MIGRATION_DATABASE_URL"] as const) {
        const url = value[key];
        if (url !== undefined && !databaseUrlIsSafe(url))
          ctx.addIssue({
            code: "custom",
            path: [key],
            message:
              "must use sslmode=verify-full when the database is on another machine (APP_ENV staging or production)",
          });
      }
      if (
        value.MIGRATION_DATABASE_URL !== undefined &&
        databaseUser(value.MIGRATION_DATABASE_URL) ===
          databaseUser(value.DATABASE_URL)
      )
        ctx.addIssue({
          code: "custom",
          path: ["MIGRATION_DATABASE_URL"],
          message:
            "must use a different role from DATABASE_URL (migrator, not app_rw)",
        });
      if (value.AUTH_SECRET === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["AUTH_SECRET"],
          message: "is required when APP_ENV is staging or production",
        });
      }
      if (
        value.AUTH_BASE_URL === undefined ||
        !value.AUTH_BASE_URL.startsWith("https://")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["AUTH_BASE_URL"],
          message:
            "must be an https:// URL when APP_ENV is staging or production",
        });
      }
    }
    if (
      value.STORAGE_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_DRIVER"],
        message:
          "must be s3 when APP_ENV is staging or production (the mock loses files on restart)",
      });
    }
    if (value.STORAGE_DRIVER === "s3") {
      for (const key of [
        "S3_ENDPOINT",
        "S3_BUCKET",
        "S3_ACCESS_KEY_ID",
        "S3_SECRET_ACCESS_KEY",
      ] as const) {
        if (value[key] === undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "is required when STORAGE_DRIVER is s3",
          });
      }
    }
    if (
      value.WHATSAPP_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["WHATSAPP_DRIVER"],
        message: "must be off or cloud when APP_ENV is staging or production",
      });
    }
    if (
      value.EMAIL_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_DRIVER"],
        message: "must be off when APP_ENV is staging or production",
      });
    }
    if (
      value.AI_TEXT_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["AI_TEXT_DRIVER"],
        message: "must be off or grok when APP_ENV is staging or production",
      });
    }
    if (value.AUTH_EMAIL_DRIVER === "resend")
      for (const key of ["AUTH_EMAIL_FROM", "RESEND_API_KEY"] as const)
        if (value[key] === undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "is required when AUTH_EMAIL_DRIVER is resend",
          });
    if (value.AI_TEXT_DRIVER === "grok") {
      for (const key of [
        "XAI_MODEL",
        "XAI_INPUT_USD_PER_MTOK",
        "XAI_OUTPUT_USD_PER_MTOK",
      ] as const) {
        if (value[key] === undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "is required when AI_TEXT_DRIVER is grok",
          });
      }
    }
    if (
      value.YOUTUBE_DRIVER === "mock" &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["YOUTUBE_DRIVER"],
        message: "must be off or google when APP_ENV is staging or production",
      });
    }
    if (
      value.YOUTUBE_DRIVER !== "off" &&
      value.APP_ENV !== "test" &&
      !value.CARRYON_TOKEN_KEY
    )
      ctx.addIssue({
        code: "custom",
        path: ["CARRYON_TOKEN_KEY"],
        message: "is required when YOUTUBE_DRIVER is mock or google",
      });
    if (value.YOUTUBE_DRIVER === "google") {
      for (const key of [
        "GOOGLE_OAUTH_CLIENT_ID",
        "GOOGLE_OAUTH_CLIENT_SECRET",
      ] as const) {
        if (value[key] === undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "is required when YOUTUBE_DRIVER is google",
          });
      }
    }
    if (
      value.CARRYON_TOKEN_KEY_PREVIOUS !== undefined &&
      value.CARRYON_TOKEN_KEY_PREVIOUS === value.CARRYON_TOKEN_KEY
    )
      ctx.addIssue({
        code: "custom",
        path: ["CARRYON_TOKEN_KEY_PREVIOUS"],
        message: "must differ from CARRYON_TOKEN_KEY",
      });
    if (
      value.DEFAULT_TENANT_SLUG !== undefined &&
      (value.APP_ENV === "production" || value.APP_ENV === "staging")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["DEFAULT_TENANT_SLUG"],
        message: "must not be set when APP_ENV is staging or production",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvValidationError";
  }
}

/**
 * The URL `npm run db:migrate` connects with (Phase 54, ADR-0083): the migrator's when set; on staging and production
 * it must be set, because there DATABASE_URL is `app_rw`, which cannot change the schema.
 */
export function migrationDatabaseUrl(
  env: Pick<ServerEnv, "APP_ENV" | "DATABASE_URL" | "MIGRATION_DATABASE_URL">,
): string {
  if (env.MIGRATION_DATABASE_URL) return env.MIGRATION_DATABASE_URL;
  if (env.APP_ENV === "staging" || env.APP_ENV === "production")
    throw new EnvValidationError(
      "MIGRATION_DATABASE_URL (the migrator role) is required to migrate when APP_ENV is staging or production",
    );
  return env.DATABASE_URL;
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map(
        (issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`,
      )
      .join("\n");
    throw new EnvValidationError(
      `Invalid environment configuration. See .env.example.\n${problems}`,
    );
  }
  return result.data;
}

let cached: ServerEnv | undefined;

export function getEnv(): ServerEnv {
  cached ??= parseEnv();
  return cached;
}
