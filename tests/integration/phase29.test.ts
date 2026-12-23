import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));
import { createDb, type DbHandle } from "@/lib/db";
import {
  MockTextProvider,
  type TextProvider,
  type TextRequest,
  type TextResult,
} from "@/integrations/ai-providers";
import {
  CarryonError,
  checkTextProvider,
  createWorkspace,
  getUsageSummary,
  runAiText,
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
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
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

describe("29B budget guard, usage log and providers", () => {
  // 1000 USD per million tokens = 1000 micro dollars per token, so the numbers are easy to follow.
  const pricing = { inputUsdPerMTok: 1000, outputUsdPerMTok: 1000 };
  // 20 characters: worst case = (ceil(20/2) + 32) + 100 = 142 tokens = 142,000 micro dollars.
  const request: TextRequest = {
    system: "0123456789",
    prompt: "abcdefghij",
    maxOutputTokens: 100,
  };
  const call = (
    context: AccessContext,
    provider: TextProvider,
    req = request,
  ) =>
    runAiText(
      handle.db,
      context,
      { purpose: "test_call", request: req },
      provider,
    );

  it("refuses a call once the budget is spent, records it as blocked and never reaches the provider", async () => {
    await saveBudget(handle.db, ctx.beta!, { monthlyLimitUsd: "0.30" });
    const mock = new MockTextProvider(pricing);
    // A 400-character answer is capped at 100 tokens: real cost (5 + 100) * 1000 = 105,000.
    mock.answerNext("y".repeat(400));
    mock.answerNext("y".repeat(400));
    const first = await call(ctx.beta!, mock);
    expect(first).toMatchObject({
      costMicroUsd: 105_000,
      inputTokens: 5,
      outputTokens: 100,
    });
    await call(ctx.beta!, mock); // 105,000 + 142,000 fits 300,000
    await expect(call(ctx.beta!, mock)).rejects.toMatchObject({
      reason: "over_budget",
    }); // 210,000 + 142,000 does not
    expect(mock.calls).toHaveLength(2);

    const usage = await getUsageSummary(handle.db, ctx.beta!);
    expect(usage).toMatchObject({
      limitMicroUsd: 300_000,
      spentMicroUsd: 210_000,
      remainingMicroUsd: 90_000,
      calls: { succeeded: 2, blocked: 1, failed: 0, reserved: 0 },
    });
    expect(usage.recent[0]).toMatchObject({
      status: "blocked",
      costMicroUsd: 0,
      errorCode: "over_budget",
    });
  });

  it("keeps usage per institute", async () => {
    const alpha = await getUsageSummary(handle.db, ctx.alpha!);
    expect(alpha.spentMicroUsd).toBe(0);
    expect(alpha.recent).toEqual([]);
    const rows = await sql<{ tenant_id: string }>(
      "select distinct tenant_id from ai_usage_logs",
    );
    expect(rows.map((r) => r.tenant_id)).toEqual([ids.beta]);
  });

  it("only this month counts", async () => {
    await sql(
      `insert into ai_usage_logs (tenant_id, workspace_id, purpose, provider, model, status, cost_micro_usd, created_at, completed_at)
       values ($1, $2, 'test_call', 'mock', 'mock-text-1', 'succeeded', 999000000, now() - interval '45 days', now() - interval '45 days')`,
      [ids.beta, ids.wsBeta],
    );
    expect((await getUsageSummary(handle.db, ctx.beta!)).spentMicroUsd).toBe(
      210_000,
    );
  });

  it("concurrent calls cannot overspend: the reservations queue on the budget lock", async () => {
    await saveBudget(handle.db, ctx.alpha!, { monthlyLimitUsd: "0.30" });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: TextProvider = {
      kind: "mock",
      model: "slow-mock",
      pricing,
      async generate(): Promise<TextResult> {
        await gate;
        return {
          ok: true,
          text: "ok",
          inputTokens: 5,
          outputTokens: 1,
          model: "slow-mock",
        };
      },
    };
    const calls = Array.from({ length: 5 }, () =>
      call(ctx.alpha!, slow).then(
        () => "ok",
        (e: CarryonError) => e.reason,
      ),
    );
    // Wait until every call has either reserved or been blocked, then let the provider answer.
    for (let i = 0; i < 100; i += 1) {
      const [{ n }] = await sql<{ n: number }>(
        "select count(*)::int as n from ai_usage_logs where tenant_id = $1",
        [ids.alpha],
      );
      if (n === 5) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    release();
    const outcomes = await Promise.all(calls);
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(2);
    expect(outcomes.filter((o) => o === "over_budget")).toHaveLength(3);
    expect((await getUsageSummary(handle.db, ctx.alpha!)).spentMicroUsd).toBe(
      12_000,
    );
  });

  it("a provider failure is a safe error; a clear refusal is free, a crash keeps the reservation", async () => {
    await saveBudget(handle.db, ctx.alpha!, { monthlyLimitUsd: "100" });
    const mock = new MockTextProvider(pricing);
    mock.failNext("rejected_400", false);
    await expect(call(ctx.alpha!, mock)).rejects.toMatchObject({
      reason: "provider_failed",
    });
    mock.throwNext();
    await expect(call(ctx.alpha!, mock)).rejects.toMatchObject({
      reason: "provider_failed",
    });
    const rows = await sql<{
      error_code: string;
      cost_micro_usd: string;
      status: string;
    }>(
      "select error_code, cost_micro_usd, status from ai_usage_logs where tenant_id = $1 and status = 'failed' order by created_at",
      [ids.alpha],
    );
    expect(rows).toEqual([
      { error_code: "rejected_400", cost_micro_usd: "0", status: "failed" },
      {
        error_code: "provider_crashed",
        cost_micro_usd: "142000",
        status: "failed",
      },
    ]);
  });

  it("a paused workspace and an off provider make no call", async () => {
    const mock = new MockTextProvider(pricing);
    await updateWorkspace(handle.db, ctx.alpha!, {
      name: "Alpha AI",
      status: "paused",
    });
    await expect(call(ctx.alpha!, mock)).rejects.toMatchObject({
      reason: "workspace_paused",
    });
    await updateWorkspace(handle.db, ctx.alpha!, {
      name: "Alpha AI",
      status: "active",
    });
    const off = { ...mock, kind: "off" as const, generate: mock.generate };
    await expect(call(ctx.alpha!, off)).rejects.toMatchObject({
      reason: "provider_off",
    });
    expect(mock.calls).toHaveLength(0);
  });

  it("stores counts and cost, never the prompt or the answer", async () => {
    const mock = new MockTextProvider(pricing);
    mock.answerNext("ANSWER-TEXT-MARKER");
    await call(ctx.alpha!, mock, {
      ...request,
      prompt: "PROMPT-TEXT-MARKER",
    });
    const dump = await sql<{ j: string }>(
      "select row_to_json(l)::text as j from ai_usage_logs l union all select row_to_json(a)::text from audit_logs a",
    );
    const text = dump.map((d) => d.j).join("\n");
    expect(text).not.toContain("PROMPT-TEXT-MARKER");
    expect(text).not.toContain("ANSWER-TEXT-MARKER");
  });

  it("the provider check needs carryon.manage; usage needs carryon.read", async () => {
    await expect(
      checkTextProvider(handle.db, ctx.principal!, new MockTextProvider()),
    ).rejects.toThrow(AccessDeniedError);
    await expect(
      checkTextProvider(handle.db, ctx.limited!, new MockTextProvider()),
    ).rejects.toThrow(AccessDeniedError);
    await expect(getUsageSummary(handle.db, ctx.principal!)).rejects.toThrow(
      AccessDeniedError,
    );
    const ok = await checkTextProvider(
      handle.db,
      ctx.alpha!,
      new MockTextProvider(),
    );
    expect(ok.text).toBe("MOCK: Reply with the single word OK.");
  });

  it("the usage log is never deleted and a finished call never changes", async () => {
    await expect(sql("delete from ai_usage_logs")).rejects.toThrow(
      /never deleted/,
    );
    await expect(
      sql(
        "update ai_usage_logs set cost_micro_usd = 0 where status = 'succeeded'",
      ),
    ).rejects.toThrow(/only a reserved AI call/);
    await expect(
      sql(
        "insert into ai_usage_logs (tenant_id, workspace_id, purpose, provider, model, status) values ($1, $2, 'x', 'mock', 'm', 'reserved')",
        [ids.alpha, ids.wsBeta],
      ),
    ).rejects.toThrow(/workspace_fk/);
  });
});
