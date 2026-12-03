import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { createDb, schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { createAuth } from "../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../src/modules/identity-access/mailer";
import {
  LastOwnerError,
  MembershipNotFoundError,
  RoleNotFoundError,
  assignRoleUnchecked,
  grantMembershipUnchecked,
  listMembers,
  revokeMembershipUnchecked,
  unassignRoleUnchecked,
} from "../src/modules/identity-access/membership-store";
import { ensureRoleTemplates } from "../src/modules/identity-access/role-sync";
import {
  createUserWithPassword,
  findUserByEmail,
} from "../src/modules/identity-access/users";
import { loadLocalEnv } from "./lib/load-env";
import { readNewPassword } from "./lib/password-prompt";

/**
 * Operator tool for access (Phase 06). There is no staff invitation screen yet, so this is how access is
 * given and taken away. Every change is written to the audit log with source "script".
 *
 *   npm run access -- list   --tenant <slug>
 *   npm run access -- grant  --tenant <slug> --email <email> --role <role> [--name "<full name>"]
 *   npm run access -- revoke --tenant <slug> --email <email>
 *   npm run access -- remove-role --tenant <slug> --email <email> --role <role>
 *
 * `grant` gives an active membership plus the role. If the email has no account yet, add --name and you are
 * asked for a password (hidden prompt, or OWNER_PASSWORD for this run). `revoke` takes effect on the person's
 * very next request. Use `create-owner` for owners.
 */
const USAGE = `Usage:
  npm run access -- list   --tenant <slug>
  npm run access -- grant  --tenant <slug> --email <email> --role <role> [--name "<full name>"]
  npm run access -- revoke --tenant <slug> --email <email>
  npm run access -- remove-role --tenant <slug> --email <email> --role <role>`;

async function main() {
  loadLocalEnv();
  const { values, positionals } = parseArgs({
    options: {
      tenant: { type: "string" },
      email: { type: "string" },
      role: { type: "string" },
      name: { type: "string" },
      reason: { type: "string" },
    },
    allowPositionals: true,
  });
  const command = positionals[0];
  const env = parseEnv();
  const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
  const tenantSlug =
    values.tenant ?? (isLocal ? env.DEFAULT_TENANT_SLUG : undefined);
  if (!command || !tenantSlug) throw new Error(USAGE);
  if (!env.AUTH_SECRET) throw new Error("AUTH_SECRET is not set.");

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id, name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, tenantSlug));
    if (!tenant) throw new Error(`No institute with slug "${tenantSlug}".`);
    const actor = { userId: null, source: "script" as const };

    if (command === "list") {
      const members = await listMembers(db, tenant.id);
      if (members.length === 0) console.log("No members yet.");
      for (const m of members) {
        console.log(
          `${m.email} (${m.name}) ${m.status}  roles: ${m.roles.join(", ") || "none"}`,
        );
      }
      return;
    }

    if (!values.email) throw new Error(USAGE);
    const auth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createUnconfiguredMailer(),
      loadTenantOrigins: async () => [],
    });
    let user = await findUserByEmail(auth, values.email);

    if (command === "grant") {
      if (!values.role) throw new Error(USAGE);
      if (!user) {
        if (!values.name) {
          throw new Error(
            'That email has no account yet. Add --name "<full name>" to create one.',
          );
        }
        const created = await createUserWithPassword(auth, {
          name: values.name,
          email: values.email,
          password: await readNewPassword(),
        });
        user = { ...created, name: values.name };
        console.log(`Created the account for ${user.email}.`);
      }
      await ensureRoleTemplates(db, tenant.id);
      const membership = await grantMembershipUnchecked(
        db,
        { tenantId: tenant.id, userId: user.id, reason: values.reason },
        actor,
      );
      if (membership.change !== "none") {
        console.log(
          membership.change === "reactivated"
            ? `Access to ${tenant.name} was switched on again for ${user.email}.`
            : `${user.email} now has access to ${tenant.name}.`,
        );
      }
      const result = await assignRoleUnchecked(
        db,
        {
          tenantId: tenant.id,
          userId: user.id,
          roleKey: values.role,
          reason: values.reason,
        },
        actor,
      );
      console.log(
        result.change === "assigned"
          ? `${user.email} now has the "${values.role}" role in ${tenant.name}.`
          : `${user.email} already had the "${values.role}" role. Nothing changed.`,
      );
      return;
    }

    if (!user) throw new Error("No account with that email address.");

    if (command === "revoke") {
      const result = await revokeMembershipUnchecked(
        db,
        { tenantId: tenant.id, userId: user.id, reason: values.reason },
        actor,
      );
      console.log(
        result.change === "revoked"
          ? `${user.email} no longer has access to ${tenant.name}. It applies from their next request.`
          : `${user.email} had no active access. Nothing changed.`,
      );
      return;
    }

    if (command === "remove-role") {
      if (!values.role) throw new Error(USAGE);
      const result = await unassignRoleUnchecked(
        db,
        {
          tenantId: tenant.id,
          userId: user.id,
          roleKey: values.role,
          reason: values.reason,
        },
        actor,
      );
      console.log(
        result.change === "removed"
          ? `Removed the "${values.role}" role from ${user.email}.`
          : `${user.email} did not have that role. Nothing changed.`,
      );
      return;
    }

    throw new Error(USAGE);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (
    error instanceof LastOwnerError ||
    error instanceof MembershipNotFoundError ||
    error instanceof RoleNotFoundError
  ) {
    console.error(`${error.message} Nothing was changed.`);
  } else if (error instanceof Error && error.name === "ZodError") {
    console.error(
      "Invalid input: check the email address, name, role and password length.",
    );
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
