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
  })
  .superRefine((value, ctx) => {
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
