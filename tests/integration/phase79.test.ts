import { createHmac, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));
const host = vi.hoisted(() => ({ value: "a.example.in" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: host.value }),
}));
const app = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  getDb: () => app.db,
}));

import { setPaymentGatewayForTests } from "@/integrations/payments";
import { setTextProviderForTests } from "@/integrations/ai-providers";
import { setWhatsAppForTests } from "@/integrations/whatsapp";
import { createDb, type DbHandle } from "@/lib/db";
import { EnvValidationError, parseEnv } from "@/lib/env";
import {
  describeServiceAccounts,
  loadServiceAccount,
  resealServiceAccounts,
  saveServiceAccount,
  ServiceAccountError,
  serviceKeys,
  setServiceAccountEnabled,
} from "@/modules/service-accounts";
import {
  paymentGatewayFor,
  textProviderFor,
  whatsAppFor,
} from "@/modules/service-accounts/providers";
import { exportInstitute } from "@/modules/tenancy/departure";

/**
 * Phase 79 (ADR-0091): two institutes with their own accounts. Neither ever uses the other's or the server's; secrets
 * are sealed at rest, never shown, exported or logged; webhooks go to the institute whose host was called, checked with
 * its secret; no account means off.
 */
const adminUrl = process.env.DATABASE_URL!;
const testDbName = `institute_os_p79_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const key = () => randomBytes(32).toString("base64");
const firstKey = key();
let handle: DbHandle;
let a: string;
let b: string;

const base = () => ({
  DATABASE_URL: testUrl,
  APP_ENV: "local",
  WHATSAPP_DRIVER: "cloud",
  AI_TEXT_DRIVER: "grok",
  XAI_MODEL: "grok-test",
  XAI_INPUT_USD_PER_MTOK: "1",
  XAI_OUTPUT_USD_PER_MTOK: "1",
  PAYMENT_GATEWAY_DRIVER: "razorpay",
  INSTITUTE_SECRETS_KEY: firstKey,
});
const useEnv = (extra: Record<string, string> = {}) => {
  live.env = parseEnv({ ...base(), ...extra });
};
const secretsOf = (who: string) => ({
  whatsapp: {
    phoneNumberId: who === "a" ? "1111100001" : "2222200002",
    accessToken: `${who}-access-token-000000000`,
    appSecret: `${who}-app-secret-0000000000`,
    verifyToken: `${who}-verify-token-00000000`,
  },
  ai: { apiKey: `xai-${who}-key-0000000000000` },
  payments: {
    keyId: `rzp_test_${who}bcdef123456`,
    keySecret: `${who}-key-secret-0000`,
    webhookSecret: `${who}-webhook-secret-0000`,
  },
});
const everySecret = ["a", "b"].flatMap((w) => {
  const s = secretsOf(w);
  return [
    s.whatsapp.accessToken,
    s.whatsapp.appSecret,
    s.whatsapp.verifyToken,
    s.ai.apiKey,
    s.payments.keySecret,
    s.payments.webhookSecret,
  ];
});
const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await handle.pool.query(text, values)).rows as T[];

beforeAll(async () => {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  await c.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await c.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "pipe",
  });
  handle = createDb(testUrl);
  app.db = handle.db;
  useEnv();
  const make = async (slug: string) => {
    const [t] = await sql<{ id: string }>(
      "insert into tenants (slug, name, primary_domain) values ($1, $1, $2) returning id",
      [`inst-${slug}`, `${slug}.example.in`],
    );
    await sql("insert into tenant_settings (tenant_id) values ($1)", [t!.id]);
    await sql(
      "insert into tenant_branding (tenant_id, short_name) values ($1, $2)",
      [t!.id, `Institute ${slug}`],
    );
    return t!.id;
  };
  a = await make("a");
  b = await make("b");
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await c.end();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useEnv();
});

/** Records what would have left the server. */
function network() {
  const calls: { url: string; auth: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      auth: new Headers(init.headers).get("authorization") ?? "",
    });
    return Response.json({}, { status: 400 });
  });
  return calls;
}
const callAll = async (tenantId: string) => {
  const db = handle.db;
  await (
    await whatsAppFor(db, tenantId)
  ).sendTemplate({
    to: "+919876543210",
    template: "t",
    language: "en",
    parameters: [],
  });
  await (
    await textProviderFor(db, tenantId)
  ).generate({ system: "s", prompt: "p", maxOutputTokens: 5 });
  const gateway = await paymentGatewayFor(db, tenantId);
  if (gateway.kind !== "off") await gateway.fetchPayment("pay_abcdefgh1234");
};

describe("institute service accounts (79)", () => {
  it("no account: everything is off and nothing leaves the server", async () => {
    const calls = network();
    expect((await whatsAppFor(handle.db, a)).kind).toBe("off");
    expect((await textProviderFor(handle.db, a)).kind).toBe("off");
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("off");
    await callAll(a);
    expect(calls).toEqual([]);
  });

  it("only one institute set up: the other stays off", async () => {
    const keys = serviceKeys();
    const mine = secretsOf("a");
    await saveServiceAccount(handle.db, keys, a, "whatsapp", mine.whatsapp);
    await saveServiceAccount(handle.db, keys, a, "ai", mine.ai);
    await saveServiceAccount(handle.db, keys, a, "payments", mine.payments);
    const calls = network();
    await callAll(b);
    expect(calls).toEqual([]);
  });

  it("each institute calls with its own keys, never the other's", async () => {
    const keys = serviceKeys();
    const theirs = secretsOf("b");
    await saveServiceAccount(handle.db, keys, b, "whatsapp", theirs.whatsapp);
    await saveServiceAccount(handle.db, keys, b, "ai", theirs.ai);
    await saveServiceAccount(handle.db, keys, b, "payments", theirs.payments);
    for (const [tenantId, who] of [
      [a, "a"],
      [b, "b"],
    ] as const) {
      const calls = network();
      await callAll(tenantId);
      const s = secretsOf(who);
      expect(calls).toHaveLength(3);
      expect(calls[0]!.url).toContain(s.whatsapp.phoneNumberId);
      expect(calls.map((c) => c.auth)).toEqual([
        `Bearer ${s.whatsapp.accessToken}`,
        `Bearer ${s.ai.apiKey}`,
        `Basic ${Buffer.from(`${s.payments.keyId}:${s.payments.keySecret}`).toString("base64")}`,
      ]);
    }
  });

  it("secrets are sealed at rest, shown only as a hint, and not in the audit log", async () => {
    const stored = JSON.stringify([
      await sql("select * from institute_service_accounts"),
      await sql("select * from audit_logs"),
      await describeServiceAccounts(handle.db, a),
    ]);
    for (const secret of everySecret) expect(stored).not.toContain(secret);
    expect(await describeServiceAccounts(handle.db, a)).toMatchObject([
      { service: "whatsapp", enabled: true, hint: "phone number ID …0001" },
      { service: "ai", enabled: true, hint: "key …0000" },
      { service: "payments", enabled: true, hint: "test key …3456" },
    ]);
    const actions = await sql<{ n: string }>(
      "select count(*) n from audit_logs where action = 'service_account.saved'",
    );
    expect(Number(actions[0]!.n)).toBe(6);
  });

  it("a sealed value copied to another institute or service does not open", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [own] = await sql<{ sealed: string }>(
      "select sealed from institute_service_accounts where tenant_id = $1 and service = 'payments'",
      [b],
    );
    await sql(
      "update institute_service_accounts set sealed = (select sealed from institute_service_accounts where tenant_id = $1 and service = 'payments') where tenant_id = $2 and service = 'payments'",
      [a, b],
    );
    expect(await loadServiceAccount(handle.db, b, "payments")).toBeNull();
    expect((await paymentGatewayFor(handle.db, b)).kind).toBe("off");
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("service_account_unreadable");
    for (const secret of everySecret) expect(logged).not.toContain(secret);
    await sql(
      "update institute_service_accounts set sealed = $1 where tenant_id = $2 and service = 'payments'",
      [own!.sealed, b],
    );
  });

  it("switching off works at once, only for that service, and keeps the values", async () => {
    await setServiceAccountEnabled(handle.db, a, "payments", false);
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("off");
    expect((await whatsAppFor(handle.db, a)).kind).toBe("cloud");
    expect((await paymentGatewayFor(handle.db, b)).kind).toBe("razorpay");
    await setServiceAccountEnabled(handle.db, a, "payments", true);
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("razorpay");
  });

  it("wrong values are refused without repeating them", async () => {
    const bad = "short secret";
    const error = await saveServiceAccount(
      handle.db,
      serviceKeys(),
      a,
      "payments",
      { keyId: "not-a-key", keySecret: bad },
    ).catch((e: unknown) => e as ServiceAccountError);
    expect(error).toBeInstanceOf(ServiceAccountError);
    expect((error as ServiceAccountError).fieldErrors).toHaveProperty("keyId");
    expect((error as ServiceAccountError).fieldErrors.webhookSecret).toBe(
      "is required",
    );
    expect((error as Error).message).not.toContain(bad);
    await expect(
      saveServiceAccount(handle.db, null, a, "ai", secretsOf("a").ai),
    ).rejects.toThrow(/INSTITUTE_SECRETS_KEY/);
  });

  it("a live payment key stays off until the server allows live payments", async () => {
    await saveServiceAccount(handle.db, serviceKeys(), a, "payments", {
      ...secretsOf("a").payments,
      keyId: "rzp_live_abcdef123456",
    });
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("off");
    useEnv({ PAYMENT_GATEWAY_LIVE: "true" });
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("razorpay");
    await saveServiceAccount(
      handle.db,
      serviceKeys(),
      a,
      "payments",
      secretsOf("a").payments,
    );
  });

  it("the server's driver still switches a service off for everyone, and tests always get the mock", async () => {
    useEnv({ WHATSAPP_DRIVER: "off", AI_TEXT_DRIVER: "off" });
    expect((await whatsAppFor(handle.db, a)).kind).toBe("off");
    expect((await textProviderFor(handle.db, a)).kind).toBe("off");
    useEnv({ APP_ENV: "test" });
    expect((await whatsAppFor(handle.db, a)).kind).toBe("mock");
    expect((await textProviderFor(handle.db, a)).kind).toBe("mock");
    expect((await paymentGatewayFor(handle.db, a)).kind).toBe("mock");
    setWhatsAppForTests(undefined);
    setTextProviderForTests(undefined);
    setPaymentGatewayForTests(undefined);
  });

  it("old server-wide keys in the environment are ignored", async () => {
    useEnv({
      RAZORPAY_KEY_ID: "rzp_test_serverwide1",
      XAI_API_KEY: "xai-server-wide-key-00000",
      WHATSAPP_ACCESS_TOKEN: "server-wide-token-000000",
    });
    await setServiceAccountEnabled(handle.db, b, "ai", false);
    const calls = network();
    await callAll(b);
    expect(JSON.stringify(calls)).not.toMatch(/server-?wide/);
    expect(calls).toHaveLength(2);
    await setServiceAccountEnabled(handle.db, b, "ai", true);
  });
});

describe("webhooks go to the institute whose host was called (79)", () => {
  const paymentCall = async (at: string, secret: string) => {
    host.value = `${at}.example.in`;
    const { POST } = await import("@/app/api/webhooks/payments/route");
    const raw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: { id: "pay_abcdefgh1234", order_id: "order_x1", amount: 100 },
        },
      },
    });
    return POST(
      new Request(`https://${host.value}/api/webhooks/payments`, {
        method: "POST",
        body: raw,
        headers: {
          "x-razorpay-signature": createHmac("sha256", secret)
            .update(raw)
            .digest("hex"),
          "x-razorpay-event-id": "evt_shared",
        },
      }),
    );
  };

  it("payments: only that institute's secret is accepted, and one institute's event id does not block another's", async () => {
    const [sa, sb] = [secretsOf("a").payments, secretsOf("b").payments];
    expect((await paymentCall("a", sb.webhookSecret)).status).toBe(401);
    expect((await paymentCall("b", sa.webhookSecret)).status).toBe(401);
    expect((await paymentCall("a", sa.webhookSecret)).status).toBe(200);
    expect(await (await paymentCall("b", sb.webhookSecret)).json()).toEqual({
      outcome: "unmatched",
    });
    expect(await (await paymentCall("b", sb.webhookSecret)).json()).toEqual({
      outcome: "duplicate_event",
    });
    const events = await sql<{ tenant_id: string }>(
      "select tenant_id from gateway_events where event_id = 'evt_shared'",
    );
    expect(events.map((e) => e.tenant_id).sort()).toEqual([a, b].sort());
  });

  it("an unknown host, or an institute without the account, is 404", async () => {
    expect(
      (await paymentCall("nobody", secretsOf("a").payments.webhookSecret))
        .status,
    ).toBe(404);
    await setServiceAccountEnabled(handle.db, b, "payments", false);
    expect(
      (await paymentCall("b", secretsOf("b").payments.webhookSecret)).status,
    ).toBe(404);
    await setServiceAccountEnabled(handle.db, b, "payments", true);
  });

  it("WhatsApp: the verify token and the signature belong to the host's institute", async () => {
    const { GET, POST } = await import("@/app/api/webhooks/whatsapp/route");
    host.value = "a.example.in";
    const verify = (token: string) =>
      GET(
        new Request(
          `https://a.example.in/api/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=123&hub.verify_token=${token}`,
        ),
      );
    expect((await verify(secretsOf("a").whatsapp.verifyToken)).status).toBe(
      200,
    );
    expect((await verify(secretsOf("b").whatsapp.verifyToken)).status).toBe(
      403,
    );
    const raw = JSON.stringify({ entry: [] });
    const send = (secret: string) =>
      POST(
        new Request("https://a.example.in/api/webhooks/whatsapp", {
          method: "POST",
          body: raw,
          headers: {
            "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`,
          },
        }),
      );
    expect((await send(secretsOf("b").whatsapp.appSecret)).status).toBe(401);
    expect((await send(secretsOf("a").whatsapp.appSecret)).status).toBe(200);
  });
});

describe("keys and leaving (79)", () => {
  it("a key rotation keeps every account working, then needs only the new key", async () => {
    const next = key();
    const both = serviceKeys({
      INSTITUTE_SECRETS_KEY: next,
      INSTITUTE_SECRETS_KEY_PREVIOUS: firstKey,
    });
    const only = serviceKeys({
      INSTITUTE_SECRETS_KEY: next,
      INSTITUTE_SECRETS_KEY_PREVIOUS: undefined,
    });
    expect(await loadServiceAccount(handle.db, a, "ai", both)).toEqual(
      secretsOf("a").ai,
    );
    expect(await resealServiceAccounts(handle.db, both!)).toBe(6);
    expect(await resealServiceAccounts(handle.db, both!)).toBe(0);
    expect(await loadServiceAccount(handle.db, b, "whatsapp", only)).toEqual(
      secretsOf("b").whatsapp,
    );
  });

  it("the institute's export holds no account and no secret", async () => {
    const { dir } = await exportInstitute(
      handle.db,
      null,
      "inst-a",
      mkdtempSync(join(tmpdir(), "p79-")),
    );
    const files = readdirSync(join(dir, "tables"));
    expect(files).toContain("audit_logs.ndjson");
    expect(files).not.toContain("institute_service_accounts.ndjson");
    const all = files
      .map((f) => readFileSync(join(dir, "tables", f), "utf8"))
      .join("");
    for (const secret of everySecret) expect(all).not.toContain(secret);
  });

  it("a real driver without the secrets key does not start", () => {
    for (const driver of [
      { WHATSAPP_DRIVER: "cloud" },
      { PAYMENT_GATEWAY_DRIVER: "razorpay" },
    ])
      expect(() => parseEnv({ DATABASE_URL: testUrl, ...driver })).toThrow(
        EnvValidationError,
      );
  });
});
