import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import {
  emailSchema,
  nameSchema,
  passwordSchema,
} from "../src/modules/identity-access/password-policy";
import { writeProviderAudit } from "../src/modules/super-admin/audit";
import {
  createProviderAuth,
  type ProviderAuth,
} from "../src/modules/super-admin/auth";
import { loadLocalEnv } from "./lib/load-env";
import { readNewPassword } from "./lib/password-prompt";

/**
 * Accounts for the super admin site (Phase 80, ADR-0092). The only way to make, reset or remove one: it needs access to
 * the server. The password is typed at a hidden prompt.
 *
 *   npm run provider:user -- --create --email you@example.in --name "Your Name"
 *   npm run provider:user -- --reset  --email you@example.in     (new password, two-step sign-in set up again)
 *   npm run provider:user -- --remove --email you@example.in
 *   npm run provider:user -- --list
 */
const pu = schema.providerUsers;

async function idOf(db: Database, email: string) {
  const [row] = await db
    .select({ id: pu.id })
    .from(pu)
    .where(eq(pu.email, email));
  return row?.id ?? null;
}

const record = (db: Database, action: string, id: string, email: string) =>
  writeProviderAudit(db, {
    providerUserId: id,
    actor: "server script",
    action,
    outcome: "done",
    details: { account: email },
  });

export async function createProviderUser(
  db: Database,
  auth: ProviderAuth,
  input: { email: string; name: string; password: string },
): Promise<string> {
  const email = emailSchema.parse(input.email);
  const name = nameSchema.parse(input.name);
  const password = passwordSchema.parse(input.password);
  if (await idOf(db, email))
    throw new Error("This account already exists. Use --reset.");
  const hash = await (await auth.$context).password.hash(password);
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(pu)
      .values({ email, name, emailVerified: true })
      .returning({ id: pu.id });
    await tx.insert(schema.providerAccounts).values({
      userId: user!.id,
      accountId: user!.id,
      providerId: "credential",
      password: hash,
    });
    await record(tx as unknown as Database, "account.created", user!.id, email);
    return user!.id;
  });
}

/** A new password, no authenticator and no sessions: the next sign-in sets two-step sign-in up again. */
export async function resetProviderUser(
  db: Database,
  auth: ProviderAuth,
  input: { email: string; password: string },
): Promise<void> {
  const email = emailSchema.parse(input.email);
  const password = passwordSchema.parse(input.password);
  const id = await idOf(db, email);
  if (!id) throw new Error("There is no such account.");
  const hash = await (await auth.$context).password.hash(password);
  await db.transaction(async (tx) => {
    await tx
      .update(schema.providerAccounts)
      .set({ password: hash })
      .where(eq(schema.providerAccounts.userId, id));
    await tx
      .delete(schema.providerTwoFactors)
      .where(eq(schema.providerTwoFactors.userId, id));
    await tx
      .delete(schema.providerSessions)
      .where(eq(schema.providerSessions.userId, id));
    await tx.update(pu).set({ twoFactorEnabled: false }).where(eq(pu.id, id));
    await record(tx as unknown as Database, "account.reset", id, email);
  });
}

export async function removeProviderUser(
  db: Database,
  input: { email: string },
): Promise<void> {
  const email = emailSchema.parse(input.email);
  await db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(pu)
      .where(eq(pu.email, email))
      .returning({ id: pu.id });
    if (!gone) throw new Error("There is no such account.");
    await record(tx as unknown as Database, "account.removed", gone.id, email);
  });
}

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      create: { type: "boolean" },
      reset: { type: "boolean" },
      remove: { type: "boolean" },
      list: { type: "boolean" },
      email: { type: "string" },
      name: { type: "string" },
    },
  });
  const chosen = [values.create, values.reset, values.remove, values.list];
  if (
    chosen.filter(Boolean).length !== 1 ||
    (!values.list && !values.email) ||
    (values.create && !values.name)
  )
    throw new Error(
      'Usage: npm run provider:user -- (--create --email <email> --name "<name>" | --reset --email <email> | --remove --email <email> | --list)',
    );
  const env = parseEnv();
  if (!env.AUTH_SECRET) throw new Error("AUTH_SECRET is not set.");
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const auth = createProviderAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: "http://localhost",
      trustedOrigins: [],
    });
    const email = values.email ?? "";
    if (values.create) {
      await createProviderUser(db, auth, {
        email,
        name: values.name!,
        password: await readNewPassword(),
      });
      console.log(
        `Created. Sign in now at https://${env.SUPER_ADMIN_HOST ?? "<SUPER_ADMIN_HOST>"}/super and set up two-step sign-in.`,
      );
    } else if (values.reset) {
      await resetProviderUser(db, auth, {
        email,
        password: await readNewPassword(),
      });
      console.log("Reset. Sign in now and set up two-step sign-in again.");
    } else if (values.remove) {
      await removeProviderUser(db, { email });
      console.log("Removed.");
    } else {
      for (const u of await db.select().from(pu).orderBy(pu.email))
        console.log(
          `${u.email}  ${u.name}  two-step ${u.twoFactorEnabled ? "on" : "NOT SET UP"}`,
        );
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("provider-user.ts"))
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error && error.name === "ZodError"
        ? "Check the email address and name; the password needs at least 10 characters."
        : error instanceof Error
          ? error.message
          : "Failed.",
    );
    process.exitCode = 1;
  });
