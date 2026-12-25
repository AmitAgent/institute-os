import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  RATE_LIMITS,
  createAuth,
  createTenantOriginLoader,
  type Auth,
} from "@/modules/identity-access/auth";
import { activeTenantDomains } from "@/modules/tenancy/domains";
import type { PasswordResetMail } from "@/modules/identity-access/mailer";
import {
  UserAlreadyExistsError,
  createUserWithPassword,
} from "@/modules/identity-access/users";
import { templateClause } from "./template-db";

/**
 * Phase 05 acceptance tests against a real, throwaway PostgreSQL database built from the migrations.
 * They drive Better Auth through its HTTP handler (the same code path as /api/auth/*), so cookies,
 * origin checks, rate limits and token rules are tested as a browser would experience them.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_auth_${process.pid}_${Date.now()}`;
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

async function waitForMail(count: number) {
  for (let i = 0; i < 50 && mails.length < count; i++)
    await new Promise((r) => setTimeout(r, 20));
  expect(mails.length).toBeGreaterThanOrEqual(count);
  return mails[count - 1]!;
}

const tokenFrom = (mail: PasswordResetMail) =>
  new URL(mail.resetUrl).pathname.split("/").pop()!;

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

describe("owner creation", () => {
  it("stores a hash, never the password, and normalises the email", async () => {
    const [row] = await sql<{ email: string; password: string }>(
      "select u.email, a.password from users u join accounts a on a.user_id = u.id where a.provider_id = 'credential'",
    );
    expect(row!.email).toBe("owner@example.in");
    expect(row!.password).not.toContain(PASSWORD);
    expect(row!.password.length).toBeGreaterThan(40);
  });

  it("refuses a duplicate in any letter case, and weak passwords", async () => {
    await expect(
      createUserWithPassword(auth, {
        name: "Other",
        email: "OWNER@Example.IN",
        password: PASSWORD,
      }),
    ).rejects.toBeInstanceOf(UserAlreadyExistsError);
    await expect(
      createUserWithPassword(auth, {
        name: "Weak",
        email: "weak@example.in",
        password: "short",
      }),
    ).rejects.toThrow();
  });

  it("the database itself rejects non-normalised or duplicate emails", async () => {
    await expect(
      sql("insert into users (name, email) values ('X', 'Mixed@Example.in')"),
    ).rejects.toThrow(/users_email_normalised/);
    await expect(
      sql("insert into users (name, email) values ('X', 'owner@example.in')"),
    ).rejects.toThrow(/users_email_key/);
  });

  it("public sign-up is disabled, so no account can be created through the API", async () => {
    const before = await sql("select 1 from users");
    const res = await call("/sign-up/email", {
      body: {
        name: "Mallory",
        email: "mallory@example.in",
        password: PASSWORD,
      },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await sql("select 1 from users")).toHaveLength(before.length);
  });
});

describe("sign-in and sessions", () => {
  it("signs in with a secure, HTTP-only, same-site cookie and opens a session", async () => {
    const res = await signIn();
    expect(res.status).toBe(200);
    const setCookie = res.headers.getSetCookie().join("\n");
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/Path=\//i);
    expect(await sessionOf(cookieFrom(res))).toMatchObject({
      email: OWNER.email,
    });
  });

  it("accepts the email in any letter case", async () => {
    const res = await signIn(PASSWORD, undefined, "  OWNER@example.IN ".trim());
    expect(res.status).toBe(200);
  });

  it("gives the same answer for a wrong password and an unknown account", async () => {
    const wrong = await signIn("not the password");
    const unknown = await signIn(PASSWORD, undefined, "nobody@example.in");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(wrong.status);
    expect(await unknown.json()).toEqual(await wrong.json());
    expect(wrong.headers.getSetCookie().join()).not.toContain("session_token");
  });

  it("does not accept a forged or random cookie", async () => {
    expect(
      await sessionOf("__Secure-better-auth.session_token=forged.value"),
    ).toBeNull();
  });

  it("sign-out ends the session on the server, not just in the browser", async () => {
    const cookie = cookieFrom(await signIn());
    expect(await sessionOf(cookie)).not.toBeNull();
    const out = await call("/sign-out", { body: {}, cookie });
    expect(out.status).toBe(200);
    expect(await sessionOf(cookie)).toBeNull();
  });

  it("an expired session is rejected", async () => {
    const cookie = cookieFrom(await signIn());
    expect(await sessionOf(cookie)).not.toBeNull();
    await sql("update sessions set expires_at = now() - interval '1 minute'");
    expect(await sessionOf(cookie)).toBeNull();
  });

  it("rejects a state-changing request from another site (CSRF origin check)", async () => {
    const res = await call("/sign-in/email", {
      body: { email: OWNER.email, password: PASSWORD },
      origin: "https://evil.example",
    });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it("accepts the origin of an active tenant domain", async () => {
    const res = await call("/sign-in/email", {
      body: { email: OWNER.email, password: PASSWORD },
      origin: "https://www.school.example.in",
    });
    expect(res.status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("throttles repeated sign-in attempts from one address, even with the right password", async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < RATE_LIMITS.signIn.max + 1; i++) {
      statuses.push((await signIn("wrong password!", ip)).status);
    }
    expect(
      statuses.slice(0, RATE_LIMITS.signIn.max).every((s) => s === 401),
    ).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await signIn(PASSWORD, ip)).status).toBe(429);
    // A different client is not affected.
    expect((await signIn(PASSWORD, freshIp())).status).toBe(200);
  });

  it("throttles password reset requests", async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < RATE_LIMITS.requestReset.max + 1; i++) {
      statuses.push(
        (
          await call("/request-password-reset", {
            body: { email: "nobody@example.in", redirectTo: "/reset-password" },
            ip,
          })
        ).status,
      );
    }
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("password reset", () => {
  const NEW_PASSWORD = "a brand new passphrase";

  async function requestReset(email: string) {
    return call("/request-password-reset", {
      body: { email, redirectTo: "/reset-password" },
    });
  }

  it("answers identically for existing and unknown addresses (no account enumeration)", async () => {
    const known = await requestReset(OWNER.email);
    const unknown = await requestReset("ghost@example.in");
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    await waitForMail(mails.length || 1);
    expect(mails.every((m) => m.to === OWNER.email)).toBe(true);
  });

  it("a reset token works once, ends all sessions, and the old password stops working", async () => {
    const oldCookie = cookieFrom(await signIn());
    const before = mails.length;
    await requestReset(OWNER.email);
    const token = tokenFrom(await waitForMail(before + 1));

    const reset = await call("/reset-password", {
      body: { newPassword: NEW_PASSWORD, token },
    });
    expect(reset.status).toBe(200);

    const reuse = await call("/reset-password", {
      body: { newPassword: "another passphrase!", token },
    });
    expect(reuse.status).toBeGreaterThanOrEqual(400);

    expect(await sessionOf(oldCookie)).toBeNull();
    expect((await signIn(PASSWORD)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  });

  it("an expired token is refused", async () => {
    const before = mails.length;
    await requestReset(OWNER.email);
    const token = tokenFrom(await waitForMail(before + 1));
    await sql(
      "update verifications set expires_at = now() - interval '1 minute'",
    );
    const res = await call("/reset-password", {
      body: { newPassword: "yet another passphrase", token },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await signIn("yet another passphrase")).status).toBe(401);
  });

  it("rejects a too-short new password", async () => {
    const before = mails.length;
    await requestReset(OWNER.email);
    const token = tokenFrom(await waitForMail(before + 1));
    const res = await call("/reset-password", {
      body: { newPassword: "short", token },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
