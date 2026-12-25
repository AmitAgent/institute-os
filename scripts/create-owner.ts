import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { createAuth } from "../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../src/modules/identity-access/mailer";
import { bootstrapOwnerUnchecked } from "../src/modules/identity-access/membership-store";
import { ensureRoleTemplates } from "../src/modules/identity-access/role-sync";
import {
  UserAlreadyExistsError,
  createUserWithPassword,
  findUserByEmail,
} from "../src/modules/identity-access/users";
import { openInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";
import { readNewPassword } from "./lib/password-prompt";

/**
 * Secure setup script for the first owner of an institute (Phase 05 + 06).
 *
 *   npm run create-owner -- --email owner@example.in --name "Owner Name" --tenant amit-coaching-hansi
 *
 * What it does, in order:
 *   1. Creates the login (only if the email has no account yet). The password is NEVER a command-line argument
 *      and never stored in code or files: set OWNER_PASSWORD for this one run, or type it at the hidden prompt
 *      (asked twice). An existing account is left exactly as it is: no password prompt, no change.
 *   2. Makes sure the institute has its role templates.
 *   3. Gives the user an active membership of that institute with the owner role. Safe to repeat.
 *
 * `--tenant` may be left out in local/test when DEFAULT_TENANT_SLUG is set. In staging/production it is required.
 * Safe to run in production (that is its purpose).
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      tenant: { type: "string" },
    },
  });
  const env = parseEnv();
  const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
  const tenantSlug =
    values.tenant ?? (isLocal ? env.DEFAULT_TENANT_SLUG : undefined);
  if (!values.email || !values.name || !tenantSlug) {
    throw new Error(
      'Usage: npm run create-owner -- --email <email> --name "<full name>" --tenant <institute-slug>',
    );
  }
  if (!env.AUTH_SECRET) {
    throw new Error("AUTH_SECRET is not set (see .env.example).");
  }

  const { db, pool } = await openInstituteDb(env, tenantSlug);
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id, name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, tenantSlug));
    if (!tenant) {
      throw new Error(
        `No institute with slug "${tenantSlug}". Locally, run npm run db:seed first.`,
      );
    }

    const auth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createUnconfiguredMailer(),
      loadTenantOrigins: async () => [],
    });

    let user = await findUserByEmail(auth, values.email);
    let createdAccount = false;
    if (!user) {
      const password = await readNewPassword();
      const created = await createUserWithPassword(auth, {
        name: values.name,
        email: values.email,
        password,
      });
      user = { ...created, name: values.name };
      createdAccount = true;
    }

    await ensureRoleTemplates(db, tenant.id);
    const result = await bootstrapOwnerUnchecked(
      db,
      { tenantId: tenant.id, userId: user.id },
      { userId: null, source: "script" },
    );

    console.log(
      createdAccount
        ? `Created the account for ${user.email}.`
        : `The account for ${user.email} already existed and was not changed.`,
    );
    console.log(
      result.membership === "none" && result.role === "none"
        ? `${user.email} was already an owner of ${tenant.name}. Nothing to do.`
        : `${user.email} is now an owner of ${tenant.name}. You can sign in.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof UserAlreadyExistsError) {
    console.error(`${error.message} Nothing was changed.`);
  } else if (error instanceof Error && error.name === "ZodError") {
    console.error(
      "Invalid input: check the email address, name and that the password has at least 10 characters.",
    );
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
