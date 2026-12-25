import { parseArgs } from "node:util";
import { and, eq, inArray } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { createAuth } from "../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../src/modules/identity-access/mailer";
import {
  BranchNotFoundError,
  EmptyBranchScopeError,
  LastOwnerError,
  MembershipNotFoundError,
  OwnerBranchScopeError,
  RoleNotFoundError,
  assignRoleUnchecked,
  grantMembershipUnchecked,
  listMembers,
  revokeMembershipUnchecked,
  setBranchScopeUnchecked,
  unassignRoleUnchecked,
} from "../src/modules/identity-access/membership-store";
import { ensureRoleTemplates } from "../src/modules/identity-access/role-sync";
import { resetTwoFactor } from "../src/modules/identity-access/two-factor";
import {
  createUserWithPassword,
  findUserByEmail,
} from "../src/modules/identity-access/users";
import { forEachInstituteDb, openInstituteDb } from "./lib/institute-db";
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
 *   npm run access -- set-branches --tenant <slug> --email <email> --branches <code>[,<code>...]
 *   npm run access -- set-branches --tenant <slug> --email <email> --all-branches
 *   npm run access -- reset-two-factor --email <email> --reason "<who asked, how they were checked>"
 *
 * `reset-two-factor` (Phase 56) removes a person's authenticator app and backup codes and ends their sessions, for a
 * lost phone. Check who is asking in person or on a known phone number first; it is audited in every institute.
 *
 * `grant` gives an active membership plus the role. If the email has no account yet, add --name and you are
 * asked for a password (hidden prompt, or OWNER_PASSWORD for this run). `revoke` takes effect on the person's
 * very next request. Use `create-owner` for owners.
 */
const USAGE = `Usage:
  npm run access -- list   --tenant <slug>
  npm run access -- grant  --tenant <slug> --email <email> --role <role> [--name "<full name>"]
  npm run access -- revoke --tenant <slug> --email <email>
  npm run access -- remove-role --tenant <slug> --email <email> --role <role>
  npm run access -- set-branches --tenant <slug> --email <email> --branches <code>[,<code>...]
  npm run access -- set-branches --tenant <slug> --email <email> --all-branches
  npm run access -- reset-two-factor --email <email> --reason "<who asked, how they were checked>"`;

async function main() {
  loadLocalEnv();
  const { values, positionals } = parseArgs({
    options: {
      tenant: { type: "string" },
      email: { type: "string" },
      role: { type: "string" },
      name: { type: "string" },
      reason: { type: "string" },
      branches: { type: "string" },
      "all-branches": { type: "boolean" },
    },
    allowPositionals: true,
  });
  const command = positionals[0];
  const env = parseEnv();
  if (command === "reset-two-factor") {
    if (!values.email || !values.reason?.trim()) throw new Error(USAGE);
    // One login per institute database: the person may have one in several of them.
    let found = false;
    await forEachInstituteDb(env, async ({ db }, label) => {
      if (!(await resetTwoFactor(db, values.email!, values.reason!.trim())))
        return;
      found = true;
      console.log(
        `Two-factor sign-in removed for ${values.email}${label ? ` at ${label}` : ""}; their sessions ended. They sign in with the password and set it up again.`,
      );
    });
    if (!found) console.log(`No account for ${values.email}.`);
    return;
  }
  const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
  const tenantSlug =
    values.tenant ?? (isLocal ? env.DEFAULT_TENANT_SLUG : undefined);
  if (!command || !tenantSlug) throw new Error(USAGE);
  if (!env.AUTH_SECRET) throw new Error("AUTH_SECRET is not set.");

  const { db, pool } = await openInstituteDb(env, tenantSlug);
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
          `${m.email} (${m.name}) ${m.status}  roles: ${m.roles.join(", ") || "none"}  branches: ${m.branchScope === "all" ? "all" : "limited"}`,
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

    if (command === "set-branches") {
      const everyBranch = values["all-branches"] === true;
      if (everyBranch === Boolean(values.branches)) throw new Error(USAGE);
      let branchIds: string[] | null = null;
      if (!everyBranch) {
        const codes = [
          ...new Set(
            values
              .branches!.split(",")
              .map((c) => c.trim().toLowerCase())
              .filter(Boolean),
          ),
        ];
        if (codes.length === 0) throw new EmptyBranchScopeError();
        const found = await db
          .select({ id: schema.branches.id, code: schema.branches.code })
          .from(schema.branches)
          .where(
            and(
              eq(schema.branches.tenantId, tenant.id),
              inArray(schema.branches.code, codes),
            ),
          );
        const missing = codes.filter((c) => !found.some((f) => f.code === c));
        if (missing.length > 0) {
          throw new Error(
            `No branch with code: ${missing.join(", ")}. Nothing was changed.`,
          );
        }
        branchIds = found.map((f) => f.id);
      }
      const result = await setBranchScopeUnchecked(
        db,
        {
          tenantId: tenant.id,
          userId: user.id,
          branchIds,
          reason: values.reason,
        },
        actor,
      );
      console.log(
        result.change === "none"
          ? `${user.email} already had that branch access. Nothing changed.`
          : result.change === "all"
            ? `${user.email} can now work in every branch of ${tenant.name}.`
            : `${user.email} is now limited to: ${values.branches}. It applies from their next request.`,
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
    error instanceof RoleNotFoundError ||
    error instanceof BranchNotFoundError ||
    error instanceof EmptyBranchScopeError ||
    error instanceof OwnerBranchScopeError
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
