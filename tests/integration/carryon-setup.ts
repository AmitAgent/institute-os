import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { createDb, type DbHandle } from "@/lib/db";
import type { KeyRing } from "@/integrations/youtube";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import { templateClause } from "./template-db";

/**
 * Shared set-up for the CarryON integration tests (Phases 29 onwards): a throwaway database with every migration, two
 * institutes (alpha and beta) with an owner each, and a principal in alpha (no CarryON permission). Test files must
 * `vi.mock("server-only", () => ({}))` before importing this.
 */
export type CarryonWorld = {
  handle: DbHandle;
  ids: { alpha: string; beta: string };
  ctx: { alpha: AccessContext; beta: AccessContext; principal: AccessContext };
  keys: KeyRing;
  sql: <T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<T[]>;
  close: () => Promise<void>;
};

export async function carryonWorld(label: string): Promise<CarryonWorld> {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl)
    throw new Error("DATABASE_URL is required for integration tests");
  const dbName = `institute_os_${label}_${process.pid}_${Date.now()}`;
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const testUrl = url.toString();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
    } as NodeJS.ProcessEnv,
    stdio: "ignore",
  });
  const handle = createDb(testUrl, { max: 8 });
  const sql = async <T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await handle.pool.query(text, params)).rows as T[];
  const script = { userId: null, source: "script" as const };
  const makeUser = async (email: string) =>
    (
      await sql<{ id: string }>(
        "insert into users (name, email) values ($1, $2) returning id",
        [email.split("@")[0], email],
      )
    )[0]!.id;
  const makeTenant = async (slug: string) => {
    const [row] = await sql<{ id: string }>(
      "insert into tenants (slug, name) values ($1, $2) returning id",
      [slug, `Institute ${slug}`],
    );
    await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
    await ensureRoleTemplates(handle.db, row!.id);
    return row!.id;
  };
  const contextOf = async (userId: string, tenantId: string) => {
    const result = await resolveAccess(handle.db, { userId, tenantId });
    if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
    return result.context;
  };
  const owner = async (tenantId: string, email: string) => {
    const userId = await makeUser(email);
    await bootstrapOwnerUnchecked(handle.db, { tenantId, userId }, script);
    return contextOf(userId, tenantId);
  };
  const alpha = await makeTenant("alpha");
  const beta = await makeTenant("beta");
  const principalId = await makeUser("principal@example.in");
  await grantMembershipUnchecked(
    handle.db,
    { tenantId: alpha, userId: principalId },
    script,
  );
  await assignRoleUnchecked(
    handle.db,
    { tenantId: alpha, userId: principalId, roleKey: "principal" },
    script,
  );
  return {
    handle,
    ids: { alpha, beta },
    ctx: {
      alpha: await owner(alpha, "owner-alpha@example.in"),
      beta: await owner(beta, "owner-beta@example.in"),
      principal: await contextOf(principalId, alpha),
    },
    keys: { current: randomBytes(32) },
    sql,
    close: async () => {
      await handle.pool.end();
      const a = new Client({ connectionString: adminUrl });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await a.end();
    },
  };
}
