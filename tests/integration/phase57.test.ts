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
  getMaintenanceView,
  MAINTENANCE_FEE_PAISE,
  MaintenanceInputError,
  recordMaintenance,
} from "@/modules/maintenance";
import { institutionToday } from "@/modules/staff";

/**
 * Phase 57 (ADR-0062): the fixed ₹1,111 maintenance charge. The owner reads it, nobody else; only the provider's
 * script records a month; the database keeps every month and refuses a paid month without date and reference.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p57_${process.pid}_${Date.now()}`;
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
let month = "";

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
  await admin.query(`CREATE DATABASE "${testDbName}"`);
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
  month = (await institutionToday(handle.db, ids.alpha)).slice(0, 7);
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 57: maintenance charge", () => {
  it("is a fixed ₹1,111 a month, due by the 10th, even before anything is recorded", async () => {
    expect(MAINTENANCE_FEE_PAISE).toBe(111_100);
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.feePaise).toBe(111_100);
    expect(view.current).toMatchObject({
      month,
      amountPaise: 111_100,
      status: "due",
      dueOn: `${month}-10`,
    });
    expect(view.history).toEqual([]);
  });

  it("is the owner's alone: a principal is refused", async () => {
    await expect(
      getMaintenanceView(handle.db, principal),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("records a paid month only with a date and reference, audit-logged as the provider's script", async () => {
    await expect(
      recordMaintenance(handle.db, {
        tenantId: ids.alpha!,
        month,
        status: "paid",
        paidOn: `${month}-05`,
      }),
    ).rejects.toBeInstanceOf(MaintenanceInputError);
    const paid = await recordMaintenance(handle.db, {
      tenantId: ids.alpha!,
      month,
      status: "paid",
      paidOn: `${month}-05`,
      reference: "UTR123456",
    });
    expect(paid).toMatchObject({ status: "paid", amountPaise: 111_100 });
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.current).toMatchObject({
      status: "paid",
      paidOn: `${month}-05`,
      reference: "UTR123456",
      overdue: false,
    });
    const [log] = await sql<{ source: string; actor_user_id: string | null }>(
      "select source, actor_user_id from audit_logs where action = 'maintenance.recorded' and tenant_id = $1",
      [ids.alpha],
    );
    expect(log).toEqual({ source: "script", actor_user_id: null });
  });

  it("keeps earlier months as history, overdue when unpaid past the 10th, waived only with a reason", async () => {
    await recordMaintenance(handle.db, {
      tenantId: ids.alpha!,
      month: "2026-01",
      status: "due",
    });
    await expect(
      recordMaintenance(handle.db, {
        tenantId: ids.alpha!,
        month: "2026-02",
        status: "waived",
      }),
    ).rejects.toBeInstanceOf(MaintenanceInputError);
    await recordMaintenance(handle.db, {
      tenantId: ids.alpha!,
      month: "2026-02",
      status: "waived",
      note: "First institute",
    });
    const view = await getMaintenanceView(handle.db, owner);
    expect(view.history.map((h) => [h.month, h.status, h.overdue])).toEqual([
      ["2026-02", "waived", false],
      ["2026-01", "due", true],
    ]);
  });

  it("never crosses institutes", async () => {
    const beta = await getMaintenanceView(handle.db, ownerBeta);
    expect(beta.current.status).toBe("due");
    expect(beta.history).toEqual([]);
  });

  it("the database keeps every month and refuses an inconsistent row", async () => {
    await expect(
      sql("delete from maintenance_charges where tenant_id = $1", [ids.alpha]),
    ).rejects.toThrow(/kept/);
    await expect(
      sql(
        "insert into maintenance_charges (tenant_id, period_month, amount_paise, status, paid_on) values ($1, '2026-03-01', 111100, 'paid', '2026-03-04')",
        [ids.alpha],
      ),
    ).rejects.toThrow(/maintenance_charges_paid_valid/);
    await expect(
      sql(
        "insert into maintenance_charges (tenant_id, period_month, amount_paise) values ($1, '2026-03-15', 111100)",
        [ids.alpha],
      ),
    ).rejects.toThrow(/maintenance_charges_month_valid/);
  });
});
