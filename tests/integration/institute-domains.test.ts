import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import {
  createInstituteDatabase,
  setInstituteDatabaseStatus,
} from "../../scripts/lib/institute-database";
import { createDb, type DbHandle } from "@/lib/db";
import { closeInstitutePools, urlForDatabase } from "@/lib/db/institutes";
import { templateClause } from "./template-db";

/**
 * Every institute on its own domain, one database each (ADR-0004, ADR-0086, ADR-0099): the app's real routes, called
 * with two different Host headers, as on the server. Only the request headers and the email service are stand-ins.
 */
let host = "";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host }),
}));

const adminUrl = process.env.DATABASE_URL!;
const tag = `${process.pid}${Date.now() % 100000}`;
const controlName = `institute_os_dom_${process.pid}_${Date.now()}`;
const names = roleNames(`d${tag}_`);
const secret = () => randomBytes(18).toString("base64url");
const pw = { app: secret(), migrator: secret(), backup: secret() };
const passwordKey = randomBytes(32).toString("base64url");
const PASSWORD = "correct horse battery";
const A = {
  slug: `dom-a-${tag}`,
  domain: "portal.sunrise-school.in",
  name: "Sunrise School",
  email: "owner@sunrise-school.in",
};
const B = {
  slug: `dom-b-${tag}`,
  domain: "moonlight.provider.in",
  name: "Moonlight Coaching",
  email: "owner@moonlight.in",
};
const created: { databaseName: string; role: string }[] = [];
let control: DbHandle;
let route: typeof import("@/app/api/auth/[...all]/route");
type Sent = { to: string[]; from: string; subject: string; text: string };
const sent: Sent[] = [];

const controlUrl = () => urlForDatabase(adminUrl, controlName);
const login = (user: string, password: string) =>
  urlForDatabase(adminUrl, controlName, { user, password });

async function asAdmin<T>(url: string, fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

let ip = 0;
/** A browser on `domain` calling the sign-in API of the same address. */
function call(
  domain: string,
  path: string,
  options: { body?: unknown; cookie?: string; origin?: string } = {},
) {
  host = domain;
  const headers = new Headers({
    host: domain,
    origin: options.origin ?? `https://${domain}`,
    "x-forwarded-for": `203.0.113.${(ip += 1)}`,
  });
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.body) headers.set("content-type", "application/json");
  // Next.js gives route handlers the address it listens on, not the public one.
  const request = new Request(`http://127.0.0.1:3000/api/auth${path}`, {
    method: options.body ? "POST" : "GET",
    headers,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  return options.body ? route.POST(request) : route.GET(request);
}
const signIn = (at: typeof A, password = PASSWORD, email = at.email) =>
  call(at.domain, "/sign-in/email", { body: { email, password } });
const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((c) => c.includes("session_token"))!
    .split(";")[0]!;
const emailAt = async (at: typeof A, cookie: string) =>
  (
    (await (await call(at.domain, "/get-session", { cookie })).json()) as {
      user?: { email: string };
    } | null
  )?.user?.email ?? null;

async function resetMail(at: typeof A): Promise<Sent> {
  const before = sent.length;
  const response = await call(at.domain, "/request-password-reset", {
    body: { email: at.email, redirectTo: "/reset-password" },
  });
  expect(response.status).toBe(200);
  await vi.waitFor(() => expect(sent.length).toBe(before + 1));
  return sent[before]!;
}
const linkIn = (mail: Sent) =>
  new URL(mail.text.match(/https?:\/\/\S+/)?.[0] ?? "about:blank");

beforeAll(async () => {
  await asAdmin(adminUrl, (c) =>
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
  const { createAuth } = await import("@/modules/identity-access/auth");
  const { createUserWithPassword } =
    await import("@/modules/identity-access/users");
  for (const at of [A, B]) {
    const made = await createInstituteDatabase({
      adminUrl: controlUrl(),
      migrationUrl: login(names.migrator, pw.migrator),
      control: control.db,
      passwordKey,
      roles: { migrator: names.migrator, backup: names.backup },
      slug: at.slug,
      domain: at.domain,
      ...(template ? { template } : {}),
    });
    created.push(made);
    const url = urlForDatabase(adminUrl, made.databaseName);
    await asAdmin(url, async (c) => {
      const t = await c.query(
        "insert into tenants (slug, name, primary_domain) values ($1, $2, $3) returning id",
        [at.slug, at.name, at.domain],
      );
      await c.query(
        "insert into tenant_settings (tenant_id, city) values ($1, 'Hisar')",
        [t.rows[0].id],
      );
      await c.query("insert into tenant_branding (tenant_id) values ($1)", [
        t.rows[0].id,
      ]);
    });
    const own = createDb(url, { max: 1 });
    await createUserWithPassword(
      createAuth({
        db: own.db,
        secret: "s".repeat(40),
        baseURL: "https://admin.provider.in",
        appEnv: "production",
        mailer: { sendPasswordReset: async () => {} },
        loadTenantOrigins: async () => [],
      }),
      { name: "Owner", email: at.email, password: PASSWORD },
    );
    await own.pool.end();
  }
  Object.assign(process.env, {
    APP_ENV: "production",
    DATABASE_URL: login(names.app, pw.app),
    DATABASE_MODE: "per_institute",
    INSTITUTE_DB_PASSWORD_KEY: passwordKey,
    AUTH_SECRET: "s".repeat(40),
    AUTH_BASE_URL: "https://admin.provider.in",
    SUPER_ADMIN_HOST: "admin.provider.in",
    STORAGE_DRIVER: "s3",
    S3_ENDPOINT: "https://s3.example.in",
    S3_BUCKET: "bucket",
    S3_ACCESS_KEY_ID: "id",
    S3_SECRET_ACCESS_KEY: "secret",
    AUTH_EMAIL_DRIVER: "resend",
    AUTH_EMAIL_FROM: "no-reply@mail.provider.in",
    RESEND_API_KEY: "re_test_0123456789",
  });
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Sent);
    return Response.json({ id: "1" });
  });
  await import("@/modules/tenancy/current");
  route = await import("@/app/api/auth/[...all]/route");
}, 300_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeInstitutePools();
  const { getControlDb } = await import("@/lib/db");
  await (
    getControlDb() as unknown as { $client: { end(): Promise<void> } }
  ).$client
    .end()
    .catch(() => {});
  await control?.pool.end();
  await asAdmin(adminUrl, async (c) => {
    for (const d of created)
      await c.query(`DROP DATABASE IF EXISTS "${d.databaseName}" WITH (FORCE)`);
    await c.query(`DROP DATABASE IF EXISTS "${controlName}" WITH (FORCE)`);
    for (const role of [...created.map((d) => d.role), ...Object.values(names)])
      await c.query(`DROP ROLE IF EXISTS "${role}"`);
  });
});

describe("sign-in and password reset on two institute domains", () => {
  it("a first request from an unknown address does not break sign-in for everyone after it", async () => {
    await call("198.51.100.7", "/get-session").catch(() => null);
    expect((await signIn(A)).status).toBe(200);
  });

  it("signs in on each domain, one right after the other", async () => {
    const a = await signIn(A);
    const b = await signIn(B);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await emailAt(A, cookieOf(a))).toBe(A.email);
    expect(await emailAt(B, cookieOf(b))).toBe(B.email);
    // A cookie names no domain, so a browser sends it only to the address that set it; elsewhere it means nothing.
    expect(a.headers.getSetCookie().join()).not.toMatch(/domain=/i);
    expect(await emailAt(B, cookieOf(a))).toBeNull();
    // An account of one institute does not exist at the other.
    expect((await signIn(B, PASSWORD, A.email)).status).toBe(401);
  });

  it("a certificate is allowed for both domains, and not for a suspended institute or anyone else", async () => {
    const { GET } = await import("@/app/api/tls/allowed/route");
    const ask = async (domain: string) =>
      (
        await GET(
          new Request(`http://127.0.0.1/api/tls/allowed?domain=${domain}`),
        )
      ).status;
    expect(await ask(A.domain)).toBe(200);
    expect(await ask(B.domain)).toBe(200);
    expect(await ask("evil.example")).toBe(403);
    await setInstituteDatabaseStatus(control.db, B.slug, "suspended");
    expect(await ask(B.domain)).toBe(403);
    await setInstituteDatabaseStatus(control.db, B.slug, "active");
  });

  it("still refuses a page of another site", async () => {
    const response = await call(A.domain, "/sign-in/email", {
      body: { email: A.email, password: PASSWORD },
      origin: "https://evil.example",
    });
    expect(response.status).toBe(403);
  });

  it.each([A, B])(
    "the reset email of $name names it, links to $domain, and the link works there only",
    async (at) => {
      const other = at === A ? B : A;
      const mail = await resetMail(at);
      expect(mail.to).toEqual([at.email]);
      expect(mail.from).toBe(`"${at.name}" <no-reply@mail.provider.in>`);
      expect(mail.subject).toContain(at.name);
      const link = linkIn(mail);
      expect(link.origin).toBe(`https://${at.domain}`);
      expect(link.pathname).toBe("/reset-password");
      const token = link.searchParams.get("token")!;
      const body = { newPassword: `new password ${at.slug}`, token };
      expect(
        (await call(other.domain, "/reset-password", { body })).status,
      ).toBe(400);
      expect((await call(at.domain, "/reset-password", { body })).status).toBe(
        200,
      );
      expect((await call(at.domain, "/reset-password", { body })).status).toBe(
        400,
      );
      expect((await signIn(at)).status).toBe(401);
      expect((await signIn(at, body.newPassword)).status).toBe(200);
      expect((await signIn(other, body.newPassword)).status).toBe(401);
    },
  );
});
