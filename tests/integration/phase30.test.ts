import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { createDb, type DbHandle } from "@/lib/db";
import { randomBytes } from "node:crypto";
import {
  encryptToken,
  MockYouTubeClient,
  type KeyRing,
} from "@/integrations/youtube";
import {
  completeYouTubeConnect,
  createWorkspace,
  getYouTubeStatus,
  startYouTubeConnect,
  type YouTubeDeps,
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

/**
 * Phase 30 acceptance tests on a real, throwaway PostgreSQL database: connecting a YouTube channel with Google mocked
 * (30A), refreshing, checking and disconnecting it (30B).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p30_${process.pid}_${Date.now()}`;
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

const keys: KeyRing = { current: randomBytes(32) };
let google: MockYouTubeClient;
const deps = (): YouTubeDeps => ({ client: google, keys });
const ORIGIN = "http://alpha.localhost:3000";

/** The browser's round trip: start, "consent" at the mock Google, come back with code and state. */
async function connect(
  context: AccessContext,
  tweak: (back: URL) => void = () => {},
  completeAs: AccessContext = context,
) {
  const started = await startYouTubeConnect(
    handle.db,
    context,
    { origin: ORIGIN },
    deps(),
  );
  const back = new URL(started.authorizationUrl);
  tweak(back);
  return completeYouTubeConnect(
    handle.db,
    completeAs,
    {
      cookie: started.stateCookie,
      state: back.searchParams.get("state"),
      code: back.searchParams.get("code"),
      error: back.searchParams.get("error"),
    },
    deps(),
  );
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
  // A second owner of alpha (another person, same institute).
  const secondId = await makeUser("second-owner@example.in");
  await grantMembershipUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: secondId },
    script,
  );
  await assignRoleUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: secondId, roleKey: "owner" },
    script,
  );
  ctx.second = await contextOf(secondId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("30A connect flow and encrypted storage", () => {
  it("needs a workspace, a configured server and carryon.manage", async () => {
    google = new MockYouTubeClient();
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "no_workspace",
    });
    await createWorkspace(handle.db, ctx.alpha!, { name: "Alpha" });
    await createWorkspace(handle.db, ctx.beta!, { name: "Beta" });
    await expect(
      startYouTubeConnect(
        handle.db,
        ctx.alpha!,
        { origin: ORIGIN },
        { client: google, keys: null },
      ),
    ).rejects.toMatchObject({ reason: "youtube_off" });
    await expect(connect(ctx.principal!)).rejects.toThrow(AccessDeniedError);
  });

  it("refuses a wrong, missing, tampered, expired or someone else's state, and a denied consent", async () => {
    google = new MockYouTubeClient();
    await expect(
      connect(ctx.alpha!, (u) => u.searchParams.set("state", "forged")),
    ).rejects.toMatchObject({ reason: "oauth_state_invalid" });
    await expect(
      connect(ctx.alpha!, (u) => u.searchParams.delete("state")),
    ).rejects.toMatchObject({ reason: "oauth_state_invalid" });
    // Started by alpha's owner, completed by beta's owner (another institute) or another person of alpha.
    await expect(
      connect(ctx.alpha!, () => {}, ctx.beta!),
    ).rejects.toMatchObject({
      reason: "oauth_state_invalid",
    });
    await expect(
      connect(ctx.alpha!, () => {}, ctx.second!),
    ).rejects.toMatchObject({ reason: "oauth_state_invalid" });
    const expired = encryptToken(
      keys,
      JSON.stringify({
        state: "S",
        verifier: "V",
        tenantId: ids.alpha,
        userId: ctx.alpha!.userId,
        redirectUri: `${ORIGIN}/api/carryon/youtube/callback`,
        expiresAt: Date.now() - 1,
      }),
      "carryon-youtube-oauth-state",
    );
    await expect(
      completeYouTubeConnect(
        handle.db,
        ctx.alpha!,
        { cookie: expired, state: "S", code: "mock-code-x", error: null },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "oauth_state_invalid" });
    await expect(
      completeYouTubeConnect(
        handle.db,
        ctx.alpha!,
        { cookie: "v1.garbage", state: "S", code: "c", error: null },
        deps(),
      ),
    ).rejects.toMatchObject({ reason: "oauth_state_invalid" });
    await expect(
      connect(ctx.alpha!, (u) => {
        u.searchParams.delete("code");
        u.searchParams.set("error", "access_denied");
      }),
    ).rejects.toMatchObject({ reason: "oauth_denied" });
    // Nothing reached Google's token endpoint, nothing was stored.
    expect(google.calls.exchangeCode).toBe(0);
    expect(await sql("select 1 from youtube_channels")).toHaveLength(0);
  });

  it("refuses and revokes when Google gives no refresh token, too little scope, or not exactly one channel", async () => {
    google = new MockYouTubeClient();
    google.omitRefreshToken = true;
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "no_refresh_token",
    });
    google = new MockYouTubeClient();
    google.grantedScopes = ["openid"];
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "scope_missing",
    });
    expect(google.revoked.size).toBe(1);
    google = new MockYouTubeClient();
    google.channels = [];
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "no_channel",
    });
    expect(google.revoked.size).toBe(1);
    google = new MockYouTubeClient();
    google.channels = [
      { id: "UCaaaaaaaaaaaaaaaaaaaaa1", title: "One" },
      { id: "UCaaaaaaaaaaaaaaaaaaaaa2", title: "Two" },
    ];
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "several_channels",
    });
    google = new MockYouTubeClient();
    google.failNext("exchangeCode", "invalid_grant");
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "oauth_failed",
    });
    expect(await sql("select 1 from youtube_channels")).toHaveLength(0);
  });

  it("connects one channel; tokens are stored encrypted and never returned or logged", async () => {
    google = new MockYouTubeClient();
    const result = await connect(ctx.alpha!);
    expect(result).toEqual({ title: "Mock Channel" });

    const status = await getYouTubeStatus(handle.db, ctx.alpha!, deps());
    expect(status.channel).toMatchObject({
      title: "Mock Channel",
      youtubeChannelId: "UCmockchannel0000000001",
      status: "connected",
      scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
    });
    const tokens = [
      ...google.issuedAccessTokens,
      ...google.issuedRefreshTokens,
    ];
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    const everything = [
      JSON.stringify(result),
      JSON.stringify(status),
      ...(
        await sql<{ j: string }>(
          "select row_to_json(c)::text as j from youtube_credentials c union all select row_to_json(y)::text from youtube_channels y union all select row_to_json(a)::text from audit_logs a",
        )
      ).map((r) => r.j),
    ].join("\n");
    for (const token of tokens) expect(everything).not.toContain(token);
    const audit = await sql<{ action: string }>(
      "select action from audit_logs where action like 'carryon.youtube%'",
    );
    expect(audit.map((a) => a.action)).toEqual(["carryon.youtube_connected"]);
  });

  it("a second connect is refused while one is connected; another institute sees nothing", async () => {
    google = new MockYouTubeClient();
    await expect(connect(ctx.alpha!)).rejects.toMatchObject({
      reason: "channel_exists",
    });
    const beta = await getYouTubeStatus(handle.db, ctx.beta!, deps());
    expect(beta.channel).toBeNull();
    expect(beta.history).toEqual([]);
    await expect(
      getYouTubeStatus(handle.db, ctx.principal!, deps()),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("the database keeps credentials with their channel and institute", async () => {
    const [cred] = await sql<{ id: string; channel_id: string }>(
      "select id, channel_id from youtube_credentials",
    );
    await expect(
      sql("update youtube_credentials set tenant_id = $1 where id = $2", [
        ids.beta,
        cred!.id,
      ]),
    ).rejects.toThrow();
    await expect(
      sql(
        "insert into youtube_credentials (tenant_id, channel_id, access_token_encrypted, refresh_token_encrypted, access_expires_at, scopes) values ($1, $2, 'v1.00000000.a', 'v1.00000000.b', now(), '{}')",
        [ids.beta, cred!.channel_id],
      ),
    ).rejects.toThrow(/channel_fk/);
    await expect(
      sql(
        "update youtube_credentials set access_token_encrypted = 'plain-token' where id = $1",
        [cred!.id],
      ),
    ).rejects.toThrow(/youtube_credentials_encrypted/);
    await expect(sql("delete from youtube_channels")).rejects.toThrow(
      /never deleted/,
    );
  });
});
