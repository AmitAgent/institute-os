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
  addDays,
  cancelLatestRecharge,
  getMaintenanceStatus,
  getMaintenanceView,
  MaintenanceInputError,
  rechargeEndsOn,
  recordRecharge,
} from "@/modules/maintenance";
import { institutionToday } from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 57.1 (ADR-0062, amended): the maintenance recharge, prepaid like a phone recharge. The owner reads it, nobody else; only
 * the provider's script records or cancels one; recharges stack; the database keeps every recharge and its price.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p571_${process.pid}_${Date.now()}`;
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
let today = "";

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
  today = await institutionToday(handle.db, ids.alpha);
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 57.1: maintenance recharge", () => {
  it("starts as not started: nothing recorded, nothing blocked", async () => {
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.feePaise).toBe(200_000);
    expect(view.status).toMatchObject({
      state: "not_started",
      validUntil: null,
    });
    expect(view.recharges).toEqual([]);
  });

  it("is the owner's alone: a principal is refused", async () => {
    await expect(
      getMaintenanceView(handle.db, principal),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("a paid recharge needs a date and reference, costs months × ₹2,000, starts today, and is audit-logged as the provider's script", async () => {
    await expect(
      recordRecharge(handle.db, {
        tenantId: ids.alpha!,
        months: 3,
        kind: "paid",
        paidOn: today,
      }),
    ).rejects.toBeInstanceOf(MaintenanceInputError);
    for (const months of [0, 13, 2.5])
      await expect(
        recordRecharge(handle.db, {
          tenantId: ids.alpha!,
          months,
          kind: "paid",
          paidOn: today,
          reference: "UTR1",
        }),
      ).rejects.toBeInstanceOf(MaintenanceInputError);
    const { recharge, status } = await recordRecharge(handle.db, {
      tenantId: ids.alpha!,
      months: 3,
      kind: "paid",
      paidOn: today,
      reference: "UTR123456",
    });
    expect(recharge).toMatchObject({
      months: 3,
      amountPaise: 600_000,
      startsOn: today,
      endsOn: rechargeEndsOn(today, 3),
    });
    expect(status.state).toBe("active");
    const [log] = await sql<{ source: string; actor_user_id: string | null }>(
      "select source, actor_user_id from audit_logs where action = 'maintenance.recharged' and tenant_id = $1",
      [ids.alpha],
    );
    expect(log).toEqual({ source: "script", actor_user_id: null });
  });

  it("a second recharge adds on after the first ends; a free one needs a reason", async () => {
    const firstEnd = rechargeEndsOn(today, 3);
    await expect(
      recordRecharge(handle.db, {
        tenantId: ids.alpha!,
        months: 1,
        kind: "free",
      }),
    ).rejects.toBeInstanceOf(MaintenanceInputError);
    const { recharge } = await recordRecharge(handle.db, {
      tenantId: ids.alpha!,
      months: 1,
      kind: "free",
      note: "Diwali gift",
    });
    expect(recharge).toMatchObject({
      amountPaise: 0,
      startsOn: addDays(firstEnd, 1),
      endsOn: rechargeEndsOn(addDays(firstEnd, 1), 1),
    });
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.status.validUntil).toBe(recharge.endsOn);
    expect(view.recharges.map((r) => r.kind)).toEqual(["free", "paid"]);
  });

  it("cancels only the latest recharge, keeping it in history", async () => {
    await expect(
      cancelLatestRecharge(handle.db, { tenantId: ids.alpha!, note: " " }),
    ).rejects.toBeInstanceOf(MaintenanceInputError);
    const { recharge, status } = await cancelLatestRecharge(handle.db, {
      tenantId: ids.alpha!,
      note: "Recorded by mistake",
    });
    expect(recharge).toMatchObject({ kind: "free", status: "cancelled" });
    expect(status.validUntil).toBe(rechargeEndsOn(today, 3));
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.recharges.map((r) => r.status)).toEqual([
      "cancelled",
      "active",
    ]);
  });

  it("works out the same end date as the database for every start day of four years, 1 to 12 months", async () => {
    // The expression is the one in the CHECK `maintenance_recharges_dates_valid`: a difference would refuse a recharge.
    const rows = await sql<{ starts: string; months: number; ends: string }>(
      `select d::date::text as starts, n as months,
         (d::date + make_interval(months => n) - interval '1 day')::date::text as ends
       from generate_series('2026-01-01'::date, '2029-12-31'::date, interval '1 day') d, generate_series(1, 12) n`,
    );
    expect(rows).toHaveLength(1461 * 12);
    expect(
      rows.filter((r) => rechargeEndsOn(r.starts, r.months) !== r.ends),
    ).toEqual([]);
  });

  it("never crosses institutes", async () => {
    const beta = await getMaintenanceView(handle.db, ownerBeta);
    expect(beta.status.state).toBe("not_started");
    expect(beta.recharges).toEqual([]);
  });

  it("an ended recharge gives 7 days of grace, then blocks; a recharge then starts today", async () => {
    const insert = (startsOn: string) =>
      sql(
        "insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on, note) values ($1, 1, 'free', 0, $2, $3, 'old')",
        [ids.beta, startsOn, rechargeEndsOn(startsOn, 1)],
      );
    // Started 33 days ago for 1 month: ended 3 to 6 days ago, so within grace.
    await insert(addDays(today, -33));
    expect((await getMaintenanceStatus(handle.db, ids.beta!)).state).toBe(
      "grace",
    );
    await sql(
      "update maintenance_recharges set status = 'cancelled', cancel_note = 'test' where tenant_id = $1",
      [ids.beta],
    );
    await insert(addDays(today, -60));
    expect((await getMaintenanceStatus(handle.db, ids.beta!)).state).toBe(
      "blocked",
    );
    const { recharge, status } = await recordRecharge(handle.db, {
      tenantId: ids.beta!,
      months: 1,
      kind: "paid",
      paidOn: today,
      reference: "UTR9",
    });
    expect(recharge.startsOn).toBe(today);
    expect(status.state).toBe("active");
  });

  it("the database keeps every recharge, its price and its dates", async () => {
    await expect(
      sql("delete from maintenance_recharges where tenant_id = $1", [
        ids.alpha,
      ]),
    ).rejects.toThrow(/kept/);
    await expect(
      sql(
        "update maintenance_recharges set amount_paise = 1 where tenant_id = $1",
        [ids.alpha],
      ),
    ).rejects.toThrow(/kept/);
    await expect(
      sql(
        "update maintenance_recharges set status = 'active', cancel_note = null where tenant_id = $1 and status = 'cancelled'",
        [ids.alpha],
      ),
    ).rejects.toThrow(/kept/);
    await expect(
      sql(
        "insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on, paid_on, reference) values ($1, 2, 'paid', 200000, '2027-01-01', '2027-02-28', '2027-01-01', 'X')",
        [ids.alpha],
      ),
    ).rejects.toThrow(/maintenance_recharges_amount_valid/);
    await expect(
      sql(
        "insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on, paid_on, reference) values ($1, 1, 'paid', 200000, '2027-01-01', '2027-03-01', '2027-01-01', 'X')",
        [ids.alpha],
      ),
    ).rejects.toThrow(/maintenance_recharges_dates_valid/);
    await expect(
      sql(
        "insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on) values ($1, 1, 'paid', 200000, '2027-01-01', '2027-01-31')",
        [ids.alpha],
      ),
    ).rejects.toThrow(/maintenance_recharges_paid_valid/);
  });
});
