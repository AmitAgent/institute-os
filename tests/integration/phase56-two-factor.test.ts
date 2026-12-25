import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import {
  createAuth,
  createTenantOriginLoader,
  type Auth,
} from "@/modules/identity-access/auth";
import { activeTenantDomains } from "@/modules/tenancy/domains";
import type { PasswordResetMail } from "@/modules/identity-access/mailer";
import { resetTwoFactor } from "@/modules/identity-access/two-factor";
import { createUserWithPassword } from "@/modules/identity-access/users";
import { templateClause } from "./template-db";

/**
 * Phase 56 (ADR-0084): two-factor sign-in through Better Auth's HTTP handler, as a browser would use it, on a
 * throwaway database built from the migrations.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_2fa_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();

const ORIGIN = "https://school.example.in";
const PASSWORD = "correct horse battery";
const OWNER = { name: "Test Owner", email: "owner@example.in" };

let handle: DbHandle;
let auth: Auth;
const mails: PasswordResetMail[] = [];
let ipCounter = 0;
const freshIp = () => `203.0.113.${++ipCounter}`;

async function call(
  path: string,
  options: {
    body?: unknown;
    method?: string;
    cookie?: string;
    ip?: string;
    origin?: string | null;
  } = {},
) {
  const headers: Record<string, string> = {
    "x-forwarded-for": options.ip ?? freshIp(),
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
  );
}

const signIn = (password = PASSWORD, ip?: string, email = OWNER.email) =>
  call("/sign-in/email", { body: { email, password }, ip });

function cookieFrom(response: Response): string {
  const raw = response.headers
    .getSetCookie()
    .find((c) => c.includes("session_token"));
  if (!raw) throw new Error("no session cookie was set");
  return raw.split(";")[0]!;
}

async function sessionOf(cookie: string) {
  const res = await call("/get-session", { cookie });
  const body = (await res.json()) as { user?: { email: string } } | null;
  return body?.user ?? null;
}

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
    },
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });
  await sql(
    "insert into tenants (slug, name, primary_domain) values ('pilot', 'Pilot Institute', 'school.example.in')",
  );
  auth = createAuth({
    db: handle.db,
    secret: "test-secret-".padEnd(40, "x"),
    baseURL: ORIGIN,
    appEnv: "test",
    mailer: { sendPasswordReset: async (mail) => void mails.push(mail) },
    loadTenantOrigins: createTenantOriginLoader(
      () => activeTenantDomains(handle.db),
      0,
    ),
  });
  await createUserWithPassword(auth, { ...OWNER, password: PASSWORD });
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

/** The current code for an otpauth:// URI, as an authenticator app would show it. */
const codeFor = (uri: string) =>
  createOTP(base32.decode(new URL(uri).searchParams.get("secret")!)).totp();

const twoFactorCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => !c.endsWith("="))
    .join("; ");

let uri = "";
let backupCodes: string[] = [];

describe("Phase 56: two-factor sign-in", () => {
  it("turning it on needs the password and then a first code from the app", async () => {
    const cookie = cookieFrom(await signIn());
    const wrong = await call("/two-factor/enable", {
      body: { password: "not the password" },
      cookie,
    });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    const res = await call("/two-factor/enable", {
      body: { password: PASSWORD },
      cookie,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      totpURI: string;
      backupCodes: string[];
    };
    uri = body.totpURI;
    backupCodes = body.backupCodes;
    expect(uri).toMatch(
      /^otpauth:\/\/totp\/Institute%20OS:owner%40example.in\?/,
    );
    expect(backupCodes).toHaveLength(10);
    // Not on yet: a sign-in still goes straight through until the first code is confirmed.
    const [before] = await sql<{ on: boolean }>(
      "select two_factor_enabled as on from users where email = $1",
      [OWNER.email],
    );
    expect(before!.on).toBe(false);
    const ok = await call("/two-factor/verify-totp", {
      body: { code: await codeFor(uri) },
      cookie,
    });
    expect(ok.status).toBe(200);
    const [after] = await sql<{ on: boolean; secret: string }>(
      "select u.two_factor_enabled as on, t.secret from users u join two_factors t on t.user_id = u.id where u.email = $1",
      [OWNER.email],
    );
    expect(after!.on).toBe(true);
    // The secret is stored encrypted, never as the key the app was given.
    expect(after!.secret).not.toContain(
      new URL(uri).searchParams.get("secret")!,
    );
  });

  it("a password alone no longer signs in; the code from the app does", async () => {
    const first = await signIn();
    expect(first.status).toBe(200);
    expect(await first.clone().json()).toMatchObject({
      twoFactorRedirect: true,
    });
    expect(
      first.headers.getSetCookie().some((c) => /session_token=[^;]/.test(c)),
    ).toBe(false);
    const pending = twoFactorCookie(first);
    const bad = await call("/two-factor/verify-totp", {
      body: { code: "000000" },
      cookie: pending,
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const good = await call("/two-factor/verify-totp", {
      body: { code: await codeFor(uri) },
      cookie: pending,
    });
    expect(good.status).toBe(200);
    expect(await sessionOf(cookieFrom(good))).toMatchObject({
      email: OWNER.email,
    });
  });

  it("a backup code works once", async () => {
    const pending = twoFactorCookie(await signIn());
    const used = await call("/two-factor/verify-backup-code", {
      body: { code: backupCodes[0] },
      cookie: pending,
    });
    expect(used.status).toBe(200);
    const again = await call("/two-factor/verify-backup-code", {
      body: { code: backupCodes[0] },
      cookie: twoFactorCookie(await signIn()),
    });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it("the provider's reset removes it and ends every session", async () => {
    const pending = twoFactorCookie(await signIn());
    const session = cookieFrom(
      await call("/two-factor/verify-totp", {
        body: { code: await codeFor(uri) },
        cookie: pending,
      }),
    );
    expect(
      await resetTwoFactor(
        handle.db,
        OWNER.email,
        "lost phone; checked in person",
      ),
    ).toBe(true);
    expect(await sessionOf(session)).toBeNull();
    const plain = await signIn();
    expect(await plain.clone().json()).not.toMatchObject({
      twoFactorRedirect: true,
    });
    cookieFrom(plain);
    expect(await resetTwoFactor(handle.db, "nobody@example.in", "x")).toBe(
      false,
    );
  });

  it("the auth hooks record sign-ins, failed attempts and a two-factor switch-off, without secrets", async () => {
    await signIn("wrong password 1");
    await call("/sign-in/email", {
      body: { email: "nobody@example.in", password: "x".repeat(12) },
    });
    const cookie = cookieFrom(await signIn());
    // Two-factor is off again after the reset; turn it on and off to see the switch-off recorded.
    const on = (await (
      await call("/two-factor/enable", { body: { password: PASSWORD }, cookie })
    ).json()) as { totpURI: string };
    const confirmed = await call("/two-factor/verify-totp", {
      body: { code: await codeFor(on.totpURI) },
      cookie,
    });
    // Confirming replaces the session cookie.
    const current = confirmed.headers
      .getSetCookie()
      .some((c) => /session_token=[^;]/.test(c))
      ? cookieFrom(confirmed)
      : cookie;
    const off = await call("/two-factor/disable", {
      body: { password: PASSWORD },
      cookie: current,
    });
    expect(off.status).toBe(200);
    const rows = await sql<{
      outcome: string;
      user_id: string | null;
      email_hash: string | null;
      network: string | null;
    }>(
      "select outcome, user_id, email_hash, network from sign_in_events order by created_at",
    );
    const outcomes = rows.map((r) => r.outcome);
    expect(outcomes).toContain("success");
    expect(outcomes).toContain("two_factor_off");
    const failures = rows.filter((r) => r.outcome === "failure");
    expect(failures.length).toBeGreaterThanOrEqual(2);
    // A known account's failure carries the user; an unknown email only its hash.
    expect(failures.some((r) => r.user_id !== null)).toBe(true);
    expect(
      failures.some(
        (r) => r.user_id === null && /^[0-9a-f]{64}$/.test(r.email_hash!),
      ),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(
      /nobody@example\.in|wrong password/,
    );
    expect(
      rows.every((r) => r.network === null || r.network.endsWith(".0/24")),
    ).toBe(true);
  });
});
