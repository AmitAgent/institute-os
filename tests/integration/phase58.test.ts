import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  checkSystemHealth,
  FeatureDependencyError,
  FeatureOffError,
  assertFeature,
  getInstituteHealth,
  isFeatureEnabled,
  listFeatureFlags,
  recordHeartbeat,
  setFeatureFlag,
} from "@/modules/operations";
import { templateClause } from "./template-db";

/**
 * Phase 58 (ADR-0063): go-live gate. Feature switches per institute (off by default, owner only, the actual member
 * recorded, dependants switched off together) and monitoring (heartbeats, queue alerts) with counts only.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p58_${process.pid}_${Date.now()}`;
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
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string) {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string) {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  await ensureRoleTemplates(handle.db, row!.id);
  return row!.id;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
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
  handle = createDb(testUrl, { max: 4 });
  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  const ownerId = await makeUser("owner@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerId },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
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
  owner = await contextOf(ownerId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  principal = await contextOf(principalId, ids.alpha);
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 58: feature switches", () => {
  it("every feature starts off, and a write behind it is refused", async () => {
    const flags = await listFeatureFlags(handle.db, owner);
    expect(flags.every((f) => !f.enabled)).toBe(true);
    expect(flags.map((f) => f.key)).toContain("education.lessons");
    await expect(
      assertFeature(handle.db, ids.alpha!, "education.lessons"),
    ).rejects.toBeInstanceOf(FeatureOffError);
  });

  it("only the owner switches; a principal is refused", async () => {
    await expect(listFeatureFlags(handle.db, principal)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      setFeatureFlag(handle.db, principal, {
        key: "education.lessons",
        enabled: true,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("a feature needs its base on first", async () => {
    await expect(
      setFeatureFlag(handle.db, owner, {
        key: "education.activities",
        enabled: true,
      }),
    ).rejects.toBeInstanceOf(FeatureDependencyError);
  });

  it("records the actual member, audits each change, and switching off takes dependants with it", async () => {
    await setFeatureFlag(handle.db, owner, {
      key: "education.lessons",
      enabled: true,
    });
    await setFeatureFlag(handle.db, owner, {
      key: "education.concepts",
      enabled: true,
    });
    await setFeatureFlag(handle.db, owner, {
      key: "education.activities",
      enabled: true,
    });
    expect(
      await isFeatureEnabled(handle.db, ids.alpha!, "education.activities"),
    ).toBe(true);
    const [row] = await sql<{ changed_by_user_id: string }>(
      "select changed_by_user_id from institute_feature_flags where tenant_id = $1 and key = 'education.lessons'",
      [ids.alpha],
    );
    expect(row!.changed_by_user_id).toBe(owner.userId);
    const { changed } = await setFeatureFlag(handle.db, owner, {
      key: "education.lessons",
      enabled: false,
    });
    expect(changed.sort()).toEqual(
      [
        "education.activities",
        "education.concepts",
        "education.lessons",
      ].sort(),
    );
    const logs = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where tenant_id = $1 and action = 'feature_flag.changed' and actor_user_id = $2",
      [ids.alpha, owner.userId],
    );
    expect(logs[0]!.n).toBe(6);
  });

  it("never crosses institutes", async () => {
    await setFeatureFlag(handle.db, owner, {
      key: "education.lessons",
      enabled: true,
    });
    expect(
      await isFeatureEnabled(handle.db, ids.beta!, "education.lessons"),
    ).toBe(false);
    const beta = await listFeatureFlags(handle.db, ownerBeta);
    expect(beta.every((f) => !f.enabled)).toBe(true);
  });

  it("the database refuses a malformed key", async () => {
    await expect(
      sql(
        "insert into institute_feature_flags (tenant_id, key, enabled, changed_by_user_id) values ($1, 'Bad Key', true, $2)",
        [ids.alpha, owner.userId],
      ),
    ).rejects.toThrow(/institute_feature_flags_key_valid/);
  });
});

describe("Phase 58: monitoring", () => {
  it("alerts when background jobs never ran, and stops once a heartbeat arrives", async () => {
    let health = await checkSystemHealth(handle.db);
    expect(health.alerts.map((a) => a.code)).toContain("cron_silent");
    await recordHeartbeat(handle.db, "cron.jobs", { remindersQueued: 0 });
    health = await checkSystemHealth(handle.db);
    expect(health.alerts.map((a) => a.code)).not.toContain("cron_silent");
    const later = new Date(Date.now() + 60 * 60_000);
    health = await checkSystemHealth(handle.db, later);
    expect(health.alerts.map((a) => a.code)).toContain("cron_silent");
  });

  it("counts late and failed messages per institute, without content", async () => {
    await sql(
      `insert into notification_jobs (tenant_id, event, channel, resource_type, resource_id, idempotency_key, status, next_run_at)
       values ($1, 'notice', 'whatsapp', 'notice', gen_random_uuid(), 'late-1', 'queued', now() - interval '2 hours')`,
      [ids.alpha],
    );
    await sql(
      `insert into notification_jobs (tenant_id, event, channel, resource_type, resource_id, idempotency_key, status, attempts, finished_at, last_error_code)
       values ($1, 'notice', 'whatsapp', 'notice', gen_random_uuid(), 'failed-1', 'failed', 6, now(), 'provider_error')`,
      [ids.alpha],
    );
    const alpha = await getInstituteHealth(handle.db, owner);
    expect(alpha.queue.overdue).toBe(1);
    expect(alpha.queue.failedLast24h).toBe(1);
    expect(alpha.alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining(["jobs_overdue", "jobs_failed"]),
    );
    const beta = await getInstituteHealth(handle.db, ownerBeta);
    expect(beta.queue.overdue).toBe(0);
    expect(JSON.stringify(alpha)).not.toMatch(/late-1|failed-1/);
    await expect(
      getInstituteHealth(handle.db, principal),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
