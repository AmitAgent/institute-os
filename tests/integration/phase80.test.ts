import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  headers: {} as Record<string, string>,
}));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(live.headers),
}));

import { createDb, type DbHandle } from "@/lib/db";
import { urlForDatabase } from "@/lib/db/institutes";
import { parseEnv } from "@/lib/env";
import { createAuth, type Auth } from "@/modules/identity-access/auth";
import { createUserWithPassword } from "@/modules/identity-access/users";
import {
  cancelInstituteRecharge,
  getInstituteRecharges,
  InstituteNotFoundError,
  listInstitutes,
  recordInstituteRecharge,
} from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { GET, POST } from "@/app/api/super/auth/[...all]/route";
import { getProviderAuth } from "@/modules/super-admin/auth";
import { applyRechargePayment } from "@/modules/maintenance/online";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import { createInstituteDatabase } from "../../scripts/lib/institute-database";
import {
  createProviderUser,
  removeProviderUser,
  resetProviderUser,
} from "../../scripts/provider-user";

/**
 * Phase 80 (ADR-0092): the provider's sign-in over HTTP as a browser would use it (host, two-step, separate from
 * institute accounts), the institutes list and recharges with one database per institute and with a shared one, the
 * audit log, and the new price beside old records.
 */
const adminUrl = process.env.DATABASE_URL!;
const tag = `${process.pid}${Date.now() % 100000}`;
const controlName = `institute_os_p80c_${process.pid}_${Date.now()}`;
const names = roleNames(`s${tag}_`);
const pw = {
  app: randomBytes(18).toString("base64url"),
  migrator: randomBytes(18).toString("base64url"),
  backup: randomBytes(18).toString("base64url"),
};
const passwordKey = randomBytes(32).toString("base64url");
const slugs = [`p80a-${tag}`, `p80b-${tag}`] as const;
const databases: string[] = [];
const HOST = "super.example.in";
const ORIGIN = `https://${HOST}`;
const SECRET = "x".repeat(40);
const ME = {
  email: "me@provider.example",
  name: "Provider",
  password: "correct horse battery",
};
let control: DbHandle;
let instituteAuth: Auth;

const controlUrl = () => urlForDatabase(adminUrl, controlName);
const login = (user: string, password: string, database = controlName) =>
  urlForDatabase(adminUrl, database, { user, password });
async function on<T>(url: string, fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const query = async <T extends object>(
  database: string,
  text: string,
  values: unknown[] = [],
) =>
  on(
    urlForDatabase(adminUrl, database),
    async (c) => (await c.query(text, values)).rows as T[],
  );
const audit = () =>
  query<{
    actor: string;
    action: string;
    outcome: string;
    institute_slug: string | null;
    details: Record<string, unknown> | null;
  }>(
    controlName,
    "select actor, action, outcome, institute_slug, details from provider_audit_logs order by created_at, id",
  );

const globals = globalThis as Record<string, unknown>;
function useEnv(extra: Record<string, string> = {}) {
  live.env = {
    ...parseEnv({
      APP_ENV: "test",
      DATABASE_MODE: "per_institute",
      DATABASE_URL: login(names.app, pw.app),
      INSTITUTE_DB_PASSWORD_KEY: passwordKey,
      AUTH_SECRET: SECRET,
      SUPER_ADMIN_HOST: HOST,
      ...extra,
    }),
    // Behave like a server: https, secure cookies and no local origins.
    APP_ENV: "production",
  };
}

let ip = 0;
async function call(
  path: string,
  options: {
    body?: unknown;
    cookie?: string;
    host?: string;
    origin?: string;
    ip?: string;
  } = {},
) {
  const host = options.host ?? HOST;
  live.headers = { host };
  const headers: Record<string, string> = {
    host,
    origin: options.origin ?? `https://${host}`,
    "x-forwarded-for": options.ip ?? `203.0.113.${++ip}`,
  };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`https://${host}/api/super/auth${path}`, {
    method: options.body === undefined ? "GET" : "POST",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return options.body === undefined ? GET(request) : POST(request);
}
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => !c.endsWith("="))
    .join("; ");
const signIn = (password = ME.password, more = {}) =>
  call("/sign-in/email", { body: { email: ME.email, password }, ...more });
const codeOf = (uri: string) =>
  createOTP(base32.decode(new URL(uri).searchParams.get("secret")!)).totp();
/** What requireProvider decides for this cookie: the actor, or where it sends the browser. */
async function gate(cookie: string, host = HOST) {
  live.headers = { host, cookie };
  try {
    return (await requireProvider()).email;
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    return digest.startsWith("NEXT_REDIRECT")
      ? digest.split(";")[2]
      : digest.includes("404")
        ? "404"
        : String(error);
  }
}
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: ME.email,
  ip: null,
};

beforeAll(async () => {
  await on(adminUrl, (c) =>
    c.query(`CREATE DATABASE "${controlName}"${templateClause()}`),
  );
  if (!templateClause())
    execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
      env: {
        ...process.env,
        DATABASE_URL: controlUrl(),
        APP_ENV: "test",
        NODE_ENV: "test",
      },
      stdio: "ignore",
    });
  await setUpRoles(controlUrl(), names, pw);
  control = createDb(login(names.app, pw.app), { max: 2 });
  const template = process.env.INTEGRATION_TEMPLATE_DB;
  for (const slug of slugs) {
    const { databaseName } = await createInstituteDatabase({
      adminUrl: controlUrl(),
      migrationUrl: login(names.migrator, pw.migrator),
      control: control.db,
      passwordKey,
      roles: { migrator: names.migrator, backup: names.backup },
      slug,
      domain: `${slug}.example.in`,
      ...(template ? { template } : {}),
    });
    databases.push(databaseName);
    await query(
      databaseName,
      "with t as (insert into tenants (slug, name, primary_domain) values ($1, $2, $3) returning id), s as (insert into students (tenant_id, full_name) select id, 'Secret Student' from t) insert into tenant_settings (tenant_id) select id from t",
      [slug, `Institute ${slug}`, `${slug}.example.in`],
    );
  }
  useEnv();
  await createProviderUser(control.db, getProviderAuth(), ME);
  instituteAuth = createAuth({
    db: control.db,
    secret: SECRET,
    baseURL: ORIGIN,
    appEnv: "production",
    mailer: { sendPasswordReset: async () => {} },
    loadTenantOrigins: async () => [],
  });
  await createUserWithPassword(instituteAuth, {
    name: "Institute Owner",
    email: "owner@institute.example",
    password: ME.password,
  });
}, 300_000);

afterAll(async () => {
  await control?.pool.end();
  const pools = globals.__institutePools as
    Map<string, { handle: DbHandle }> | undefined;
  for (const { handle } of pools?.values() ?? []) await handle.pool.end();
  await (globals.__instituteOsControl as DbHandle | undefined)?.pool.end();
  await on(adminUrl, async (c) => {
    for (const d of [...databases, controlName])
      await c.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
    for (const role of [
      ...databases.map((d) => `${d}_app`),
      names.app,
      names.migrator,
      names.backup,
    ])
      await c.query(`DROP ROLE IF EXISTS "${role}"`);
  });
});

describe("provider sign-in (80)", () => {
  let first = "";
  let uri = "";
  let backup: string[] = [];

  it("exists only on the provider's host, and only the listed endpoints", async () => {
    expect(
      (await signIn(ME.password, { host: "school.example.in" })).status,
    ).toBe(404);
    expect(await gate("", "school.example.in")).toBe("404");
    expect(await gate("")).toBe("/super/sign-in");
    for (const path of [
      "/sign-up/email",
      "/request-password-reset",
      "/two-factor/disable",
      "/update-user",
      "/change-password",
      "/delete-user",
    ])
      expect([400, 404], path).toContain(
        (
          await call(path, {
            body: { email: ME.email, password: ME.password, name: "x" },
          })
        ).status,
      );
    expect(
      (await signIn(ME.password, { origin: "https://evil.example" })).status,
    ).toBe(403);
  });

  it("an institute owner's account and session do not work here", async () => {
    const wrong = await call("/sign-in/email", {
      body: { email: "owner@institute.example", password: ME.password },
    });
    expect(wrong.status).toBe(401);
    const theirs = await instituteAuth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": "198.51.100.1",
        },
        body: JSON.stringify({
          email: "owner@institute.example",
          password: ME.password,
        }),
      }),
    );
    expect(theirs.status).toBe(200);
    const cookie = cookies(theirs);
    expect(await gate(cookie)).toBe("/super/sign-in");
    // Not even under the provider cookie's name.
    expect(
      await gate(cookie.replaceAll("better-auth", "institute-os-provider")),
    ).toBe("/super/sign-in");
  });

  it("a password alone opens nothing but the two-step set-up", async () => {
    expect((await signIn("wrong password here")).status).toBe(401);
    const response = await signIn();
    expect(response.status).toBe(200);
    first = cookies(response);
    expect(response.headers.getSetCookie().join()).toMatch(
      /__Secure-institute-os-provider\.session_token.*HttpOnly.*SameSite=Strict/i,
    );
    expect(await gate(first)).toBe("/super/security");
    const other = cookies(await signIn());
    const setup = await call("/two-factor/enable", {
      cookie: first,
      body: { password: ME.password, method: "totp" },
    });
    const data = (await setup.json()) as {
      totpURI: string;
      backupCodes: string[];
    };
    uri = data.totpURI;
    backup = data.backupCodes;
    expect(await gate(first)).toBe("/super/security");
    const done = await call("/two-factor/verify-totp", {
      cookie: first,
      body: { code: await codeOf(uri) },
    });
    expect(done.status).toBe(200);
    first = cookies(done) || first;
    expect(await gate(first)).toBe(ME.email);
    // The other password-only session, perhaps someone else's, ended.
    expect(await gate(other)).toBe("/super/sign-in");
  });

  it("then every sign-in needs a code; a device cannot be trusted; two-step cannot be switched off", async () => {
    const half = await signIn();
    expect(await half.json()).toMatchObject({ twoFactorRedirect: true });
    const pending = cookies(half);
    expect(await gate(pending)).toBe("/super/sign-in");
    expect(
      (
        await call("/two-factor/verify-totp", {
          cookie: pending,
          body: { code: "000000" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call("/two-factor/verify-totp", {
          cookie: pending,
          body: { code: await codeOf(uri), trustDevice: true },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("/two-factor/disable", {
          cookie: first,
          body: { password: ME.password },
        })
      ).status,
    ).toBe(404);
    const ok = await call("/two-factor/verify-backup-code", {
      cookie: pending,
      body: { code: backup[0] },
    });
    expect(ok.status).toBe(200);
    expect(await gate(cookies(ok))).toBe(ME.email);
    expect(await gate(first)).toBe("/super/sign-in");
  });

  it("guessing passwords is throttled per address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++)
      statuses.push(
        (await signIn("wrong password here", { ip: "192.0.2.9" })).status,
      );
    expect(statuses.at(-1)).toBe(429);
  });

  it("the server script resets and removes an account, ending its sessions", async () => {
    const auth = getProviderAuth();
    await resetProviderUser(control.db, auth, {
      email: ME.email,
      password: "another long password",
    });
    expect((await signIn()).status).toBe(401);
    const again = cookies(await signIn("another long password"));
    expect(await gate(again)).toBe("/super/security");
    await removeProviderUser(control.db, { email: ME.email });
    expect(await gate(again)).toBe("/super/sign-in");
  });

  it("all of it is in the audit log, without passwords or codes", async () => {
    const rows = await audit();
    const seen = new Set(rows.map((r) => `${r.action}:${r.outcome}`));
    for (const wanted of [
      "account.created:done",
      "auth.password:failed",
      "auth.password:done",
      "auth.two_step_setup:done",
      "auth.code:done",
      "auth.code:failed",
      "auth.backup_code:done",
      "account.reset:done",
      "account.removed:done",
    ])
      expect(seen, wanted).toContain(wanted);
    const all = JSON.stringify(rows);
    for (const secret of [
      ME.password,
      "another long password",
      backup[0]!,
      "owner@institute.example",
    ])
      expect(all).not.toContain(secret);
    for (const change of [
      "update provider_audit_logs set actor = 'x'",
      "delete from provider_audit_logs",
      "truncate provider_audit_logs",
    ])
      await expect(query(controlName, change)).rejects.toThrow(/append-only/);
  });
});

describe("institutes and recharges (80)", () => {
  it("lists every institute without student data; one that does not answer is still listed", async () => {
    const list = await listInstitutes();
    expect(list.filter((i) => i.reachable)).toHaveLength(2);
    expect(list[0]).toMatchObject({
      slug: slugs[0],
      domain: `${slugs[0]}.example.in`,
      status: "active",
      students: 0,
      maintenance: { state: "not_started" },
    });
    expect(JSON.stringify(list)).not.toContain("Secret Student");
    await query(
      controlName,
      "insert into institute_databases (slug, database_name) values ('gone', 'io_gone')",
    );
    expect((await listInstitutes()).find((i) => i.slug === "gone")).toEqual({
      reachable: false,
      slug: "gone",
      domain: null,
    });
    await query(
      controlName,
      "update institute_databases set status = 'erased' where slug = 'gone'",
    );
    expect(await listInstitutes()).toHaveLength(2);
    await expect(getInstituteRecharges("gone")).rejects.toBeInstanceOf(
      InstituteNotFoundError,
    );
  });

  it("records a recharge in that institute only, at the new price, with both audit logs", async () => {
    const { recharge } = await recordInstituteRecharge(actor, slugs[0], {
      kind: "paid",
      months: 2,
      paidOn: "2026-12-24",
      reference: "UTR-80",
      expectedValidUntil: null,
    });
    expect(recharge.amountPaise).toBe(400_000);
    expect((await getInstituteRecharges(slugs[1])).view.recharges).toEqual([]);
    const listed = (await listInstitutes()).find((i) => i.slug === slugs[0]);
    expect(listed).toMatchObject({
      maintenance: { validUntil: recharge.endsOn },
    });
    expect(
      await query(
        databases[0]!,
        "select source, actor_user_id from audit_logs where action = 'maintenance.recharged'",
      ),
    ).toEqual([{ source: "app", actor_user_id: null }]);
    const mine = (await audit()).filter((r) => r.action === "recharge.record");
    expect(mine.map((r) => [r.outcome, r.institute_slug, r.actor])).toEqual([
      ["started", slugs[0], ME.email],
      ["done", slugs[0], ME.email],
    ]);
  });

  it("a second click or an old page records nothing; the same rules as the script apply", async () => {
    const paid = {
      kind: "paid" as const,
      months: 2,
      paidOn: "2026-12-24",
      reference: "UTR-80",
      expectedValidUntil: null,
    };
    await expect(
      recordInstituteRecharge(actor, slugs[0], paid),
    ).rejects.toThrow(/changed since/);
    const { view } = await getInstituteRecharges(slugs[0]);
    const now = { expectedValidUntil: view.status.validUntil };
    for (const bad of [
      { ...paid, ...now, months: 13 },
      { ...paid, ...now, reference: "" },
      { ...paid, ...now, paidOn: undefined },
      { kind: "free" as const, months: 1, ...now },
    ])
      await expect(
        recordInstituteRecharge(actor, slugs[0], bad),
      ).rejects.toThrow();
    expect((await getInstituteRecharges(slugs[0])).view.recharges).toHaveLength(
      1,
    );
    expect(
      (await audit()).filter(
        (r) => r.outcome === "failed" && r.action === "recharge.record",
      ),
    ).toHaveLength(5);
  });

  it("cancels only the recharge that was shown, and only the latest", async () => {
    const { view } = await getInstituteRecharges(slugs[0]);
    const older = view.recharges[0]!;
    const { recharge } = await recordInstituteRecharge(actor, slugs[0], {
      kind: "free",
      months: 1,
      note: "Gift",
      expectedValidUntil: view.status.validUntil,
    });
    await expect(
      cancelInstituteRecharge(actor, slugs[0], {
        rechargeId: older.id,
        note: "x",
      }),
    ).rejects.toThrow(/changed since/);
    await cancelInstituteRecharge(actor, slugs[0], {
      rechargeId: recharge.id,
      note: "Mistake",
    });
    const after = await getInstituteRecharges(slugs[0]);
    expect(after.view.status.validUntil).toBe(older.endsOn);
    expect(after.view.recharges.map((r) => r.status).sort()).toEqual([
      "active",
      "cancelled",
    ]);
  });

  it("works for a suspended institute, and with one shared database", async () => {
    await query(
      controlName,
      "update institute_databases set status = 'suspended' where slug = $1",
      [slugs[1]],
    );
    expect((await getInstituteRecharges(slugs[1])).tenant.slug).toBe(slugs[1]);
    await query(
      controlName,
      "update institute_databases set status = 'active' where slug = $1",
      [slugs[1]],
    );

    const before = globals.__instituteOsControl as DbHandle;
    delete globals.__instituteOsControl;
    useEnv({
      DATABASE_MODE: "single",
      DATABASE_URL: urlForDatabase(adminUrl, databases[0]!),
    });
    try {
      const list = await listInstitutes();
      expect(list.map((i) => i.slug)).toEqual([slugs[0]]);
      expect(
        (await getInstituteRecharges(slugs[0])).view.recharges,
      ).toHaveLength(2);
      await expect(getInstituteRecharges(slugs[1])).rejects.toBeInstanceOf(
        InstituteNotFoundError,
      );
    } finally {
      await (globals.__instituteOsControl as DbHandle | undefined)?.pool.end();
      globals.__instituteOsControl = before;
      useEnv();
    }
  });
});

describe("price change (80)", () => {
  it("old records stay valid and keep their price; an order opened before the change is honoured; nothing new can use the old price", async () => {
    const database = databases[1]!;
    const file = (path: string) => readFileSync(path, "utf8");
    // Newest first, as always: partners (0101) point at the provider accounts of 0095.
    await query(
      database,
      file("drizzle/down/0101_partnership_ledger.down.sql"),
    );
    await query(database, file("drizzle/down/0095_super_admin.down.sql"));
    await query(
      database,
      `with t as (select id from tenants), u as (insert into users (name, email) values ('Owner', 'o@example.in') returning id),
        o as (insert into maintenance_orders (tenant_id, months, amount_paise, provider, provider_order_id, created_by_user_id)
          select t.id, 1, 111100, 'mock', 'order_old', u.id from t, u)
        insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on, paid_on, reference)
          select id, 3, 'paid', 333300, '2026-10-01', '2026-12-31', '2026-10-01', 'OLD' from t`,
    );
    await query(database, file("drizzle/0095_super_admin.sql"));
    expect(
      await query(
        database,
        "select monthly_paise, amount_paise::int from maintenance_recharges",
      ),
    ).toEqual([{ monthly_paise: 111100, amount_paise: 333300 }]);

    const old = (months: number, ref: string) =>
      query(
        database,
        `insert into maintenance_recharges (tenant_id, months, kind, monthly_paise, amount_paise, starts_on, ends_on, paid_on, reference)
          select id, $1, 'paid', 111100, $1 * 111100, '2030-01-01', ('2030-01-01'::date + make_interval(months => $1) - interval '1 day')::date, '2027-01-01', $2 from tenants`,
        [months, ref],
      );
    await expect(old(2, "NEW")).rejects.toThrow(/2,000 rupees/);

    const db = createDb(urlForDatabase(adminUrl, database), { max: 1 });
    try {
      const paid = {
        provider: "mock" as const,
        orderId: "order_old",
        paymentId: "pay_old",
        amountPaise: 111_100,
      };
      expect(await applyRechargePayment(db.db, paid)).toMatchObject({
        status: "paid",
      });
      expect(await applyRechargePayment(db.db, paid)).toMatchObject({
        status: "paid",
      });
    } finally {
      await db.pool.end();
    }
    const rows = await query<{ reference: string; monthly_paise: number }>(
      database,
      "select reference, monthly_paise from maintenance_recharges order by starts_on",
    );
    expect(rows).toEqual([
      { reference: "OLD", monthly_paise: 111100 },
      { reference: "pay_old", monthly_paise: 111100 },
    ]);
    // The order is settled, so the exception is over.
    await expect(old(1, "AGAIN")).rejects.toThrow(/2,000 rupees/);
    await expect(
      query(
        database,
        "update maintenance_recharges set status = 'cancelled', cancel_note = 'x', monthly_paise = 200000 where reference = 'OLD'",
      ),
    ).rejects.toThrow();
    await query(
      database,
      "update maintenance_recharges set status = 'cancelled', cancel_note = 'x' where reference = 'pay_old'",
    );
  });
});
