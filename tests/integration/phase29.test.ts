import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  CarryonError,
  createWorkspace,
  getBrandingProfile,
  getBudgetLimit,
  getChannelSettings,
  getWorkspace,
  loadBrandingProfile,
  saveBrandingProfile,
  saveBudget,
  saveChannelSettings,
  updateWorkspace,
} from "@/modules/ai-carryon";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import { createBranch } from "@/modules/organisation";

/**
 * Phase 29 acceptance tests on a real, throwaway PostgreSQL database: CarryON workspaces, settings, branding and
 * budget kept apart per institute (29A).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p29_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const testEnv = {
  ...process.env,
  DATABASE_URL: testUrl,
  APP_ENV: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv;

let handle: DbHandle;
const script = { userId: null, source: "script" as const };
const ids = {} as Record<string, string>;
const ctx = {} as Record<string, AccessContext>;

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  return row!.id;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function owner(tenantId: string, email: string) {
  const userId = await makeUser(email);
  await bootstrapOwnerUnchecked(handle.db, { tenantId, userId }, script);
  return contextOf(userId, tenantId);
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 8 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  ctx.alpha = await owner(ids.alpha, "owner-alpha@example.in");
  ctx.beta = await owner(ids.beta, "owner-beta@example.in");

  // A principal (no CarryON keys) and a holder of carryon.manage limited to one branch.
  const principalId = await makeUser("principal@example.in");
  await grantMembershipUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: principalId },
    script,
  );
  await assignRoleUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: principalId, roleKey: "principal" },
    script,
  );
  ctx.principal = await contextOf(principalId, ids.alpha);
  const north = await createBranch(handle.db, ctx.alpha!, {
    code: "north",
    name: "North",
  });
  // Owners always have every branch, so a branch-limited holder of carryon.manage is built by hand: the services must
  // still refuse, because CarryON is institute-wide.
  ctx.limited = {
    ...ctx.alpha!,
    branchScope: { kind: "limited", branchIds: new Set([north.id]) },
  };
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("29A workspace, settings and isolation", () => {
  it("starts with no workspace; settings need one", async () => {
    expect(await getWorkspace(handle.db, ctx.alpha!)).toBeNull();
    await expect(
      saveChannelSettings(handle.db, ctx.alpha!, {
        shortsEnabled: true,
        longFormEnabled: false,
        liveEnabled: false,
        defaultVisibility: "private",
      }),
    ).rejects.toThrow(CarryonError);
  });

  it("only an owner over all branches can set it up; one per institute; budget starts at zero", async () => {
    await expect(
      createWorkspace(handle.db, ctx.principal!, { name: "X" }),
    ).rejects.toThrow(AccessDeniedError);
    await expect(
      createWorkspace(handle.db, ctx.limited!, { name: "X" }),
    ).rejects.toThrow(AccessDeniedError);
    const a = await createWorkspace(handle.db, ctx.alpha!, {
      name: "Alpha CarryON",
    });
    const b = await createWorkspace(handle.db, ctx.beta!, {
      name: "Beta CarryON",
    });
    expect(a.id).not.toBe(b.id);
    await expect(
      createWorkspace(handle.db, ctx.alpha!, { name: "Again" }),
    ).rejects.toMatchObject({ reason: "workspace_exists" });
    expect(await getBudgetLimit(handle.db, ctx.alpha!)).toBe(0);
    ids.wsAlpha = a.id;
    ids.wsBeta = b.id;
  });

  it("people without carryon.read cannot even read it", async () => {
    await expect(getWorkspace(handle.db, ctx.principal!)).rejects.toThrow(
      AccessDeniedError,
    );
    await expect(getChannelSettings(handle.db, ctx.principal!)).rejects.toThrow(
      AccessDeniedError,
    );
  });

  it("two institutes keep separate channel settings, branding and budget", async () => {
    await saveChannelSettings(handle.db, ctx.alpha!, {
      shortsEnabled: true,
      longFormEnabled: false,
      liveEnabled: true,
      defaultVisibility: "unlisted",
      topics: "Class 10 physics",
    });
    await saveChannelSettings(handle.db, ctx.beta!, {
      shortsEnabled: false,
      longFormEnabled: true,
      liveEnabled: false,
      defaultVisibility: "private",
      topics: "",
    });
    await saveBrandingProfile(handle.db, ctx.alpha!, {
      displayName: "Alpha Classes",
      defaultLanguage: "hi",
      defaultHashtags: ["physics"],
      socialLinks: ["https://example.in/alpha"],
    });
    await saveBrandingProfile(handle.db, ctx.beta!, {
      displayName: "Beta Academy",
      defaultLanguage: "en",
    });
    await saveBudget(handle.db, ctx.alpha!, { monthlyLimitUsd: "5" });
    await saveBudget(handle.db, ctx.beta!, { monthlyLimitUsd: "0.50" });

    const alpha = await getChannelSettings(handle.db, ctx.alpha!);
    const beta = await getChannelSettings(handle.db, ctx.beta!);
    expect(alpha).toMatchObject({
      saved: true,
      longFormEnabled: false,
      defaultVisibility: "unlisted",
      topics: "Class 10 physics",
    });
    expect(beta).toMatchObject({
      saved: true,
      shortsEnabled: false,
      defaultVisibility: "private",
      topics: null,
    });
    expect((await getBrandingProfile(handle.db, ctx.alpha!))?.displayName).toBe(
      "Alpha Classes",
    );
    expect(
      (await getBrandingProfile(handle.db, ctx.beta!))?.defaultHashtags,
    ).toEqual([]);
    expect(await getBudgetLimit(handle.db, ctx.alpha!)).toBe(5_000_000);
    expect(await getBudgetLimit(handle.db, ctx.beta!)).toBe(500_000);
    // Branding is read by institute: another institute's workspace id gives nothing.
    expect(
      await loadBrandingProfile(handle.db, ids.alpha!, ids.wsBeta!),
    ).toBeNull();
  });

  it("the principal cannot change anything; changes are audited", async () => {
    await expect(
      saveBudget(handle.db, ctx.principal!, { monthlyLimitUsd: "100" }),
    ).rejects.toThrow(AccessDeniedError);
    const audit = await sql<{ action: string }>(
      "select action from audit_logs where tenant_id = $1 and action like 'carryon.%' order by created_at",
      [ids.alpha],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "carryon.workspace_created",
      "carryon.channel_settings_saved",
      "carryon.branding_saved",
      "carryon.budget_saved",
    ]);
  });

  it("pausing is kept, renaming works", async () => {
    await updateWorkspace(handle.db, ctx.alpha!, {
      name: "Alpha AI",
      status: "paused",
    });
    expect(await getWorkspace(handle.db, ctx.alpha!)).toMatchObject({
      name: "Alpha AI",
      status: "paused",
    });
    await updateWorkspace(handle.db, ctx.alpha!, {
      name: "Alpha AI",
      status: "active",
    });
  });

  it("the database refuses deletes, moves, public visibility, no-review and cross-institute links", async () => {
    await expect(
      sql("delete from carryon_workspaces where id = $1", [ids.wsAlpha]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql("update carryon_workspaces set tenant_id = $1 where id = $2", [
        ids.beta,
        ids.wsAlpha,
      ]),
    ).rejects.toThrow();
    await expect(
      sql(
        "update carryon_channel_settings set default_visibility = 'public' where workspace_id = $1",
        [ids.wsAlpha],
      ),
    ).rejects.toThrow(/visibility_valid/);
    await expect(
      sql(
        "update carryon_channel_settings set review_required = false where workspace_id = $1",
        [ids.wsAlpha],
      ),
    ).rejects.toThrow(/review_required/);
    await expect(
      sql("update ai_budgets set workspace_id = $1 where workspace_id = $2", [
        ids.wsBeta,
        ids.wsAlpha,
      ]),
    ).rejects.toThrow(/workspace_fk/);
  });
});
