import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "s".repeat(32);
const VERIFY = "v".repeat(20);
const ACCOUNT = { appSecret: SECRET, verifyToken: VERIFY };
/** What the institute of the called host has. */
const state = {
  account: ACCOUNT as typeof ACCOUNT | null,
  institute: { id: "tenant-a" } as { id: string } | Response,
};
const applied = vi.fn(
  async (_db: unknown, _tenantId: string, updates: unknown[]) => ({
    applied: updates.length,
    ignored: 0,
  }),
);

vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  getDb: () => "db",
}));
vi.mock("@/modules/tenancy/webhook", () => ({
  webhookInstitute: async () => state.institute,
}));
vi.mock("@/modules/service-accounts", () => ({
  loadServiceAccount: async () => state.account,
}));
vi.mock("@/modules/notifications/deliveries", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/notifications/deliveries")>();
  return { ...actual, applyStatusUpdates: applied };
});

const { GET, POST } = await import("@/app/api/webhooks/whatsapp/route");
const { parseStatusUpdates } =
  await import("@/modules/notifications/deliveries");

const body = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [
    {
      changes: [
        {
          value: {
            statuses: [
              { id: "wamid.1", status: "delivered", timestamp: "1797000000" },
              {
                id: "wamid.2",
                status: "failed",
                timestamp: "1797000060",
                errors: [{ code: 131026, title: "undeliverable" }],
              },
              { id: "wamid.3", status: "deleted", timestamp: "1797000000" },
              { id: "", status: "read", timestamp: "x" },
            ],
            messages: [{ from: "919876543210", text: { body: "hi" } }],
          },
        },
      ],
    },
  ],
});
const sign = (raw: string, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const post = (raw: string, signature?: string) =>
  POST(
    new Request("https://x.test/api/webhooks/whatsapp", {
      method: "POST",
      body: raw,
      headers: signature ? { "x-hub-signature-256": signature } : {},
    }),
  );

beforeEach(() => {
  applied.mockClear();
  state.account = ACCOUNT;
  state.institute = { id: "tenant-a" };
});

describe("WhatsApp webhook (25B.2)", () => {
  it("refuses a forged, missing or wrong-key signature before reading anything", async () => {
    for (const signature of [
      undefined,
      "sha256=" + "0".repeat(64),
      sign(body, "another-secret-of-enough-length"),
      sign(body + " "),
      sign(body).toUpperCase(),
    ]) {
      const response = await post(body, signature);
      expect(response.status).toBe(401);
    }
    // A tampered body with the original signature.
    expect(
      (await post(body.replace("delivered", "read"), sign(body))).status,
    ).toBe(401);
    expect(applied).not.toHaveBeenCalled();
  });

  it("applies a correctly signed body, and 404s when not configured", async () => {
    const response = await post(body, sign(body));
    expect(response.status).toBe(200);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(applied.mock.calls[0]![1]).toBe("tenant-a");
    expect(applied.mock.calls[0]![2]).toHaveLength(2);

    state.account = null;
    expect((await post(body, sign(body))).status).toBe(404);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it("an unknown host is 404 even with a good signature", async () => {
    state.institute = Response.json({}, { status: 404 });
    expect((await post(body, sign(body))).status).toBe(404);
    expect(applied).not.toHaveBeenCalled();
  });

  it("a signed body that is not JSON is a 400", async () => {
    expect((await post("{nope", sign("{nope"))).status).toBe(400);
    expect(applied).not.toHaveBeenCalled();
  });

  it("echoes the challenge only for the verify token", async () => {
    const get = (q: string) =>
      GET(new Request(`https://x.test/api/webhooks/whatsapp?${q}`));
    const ok = await get(
      `hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`,
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("12345");
    expect(
      (await get("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"))
        .status,
    ).toBe(403);
    expect(
      (
        await get(
          `hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=<script>`,
        )
      ).status,
    ).toBe(403);
    state.account = null;
    expect(
      (
        await get(
          `hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`,
        )
      ).status,
    ).toBe(404);
  });

  it("reads only status updates, and maps provider errors to a code", () => {
    expect(parseStatusUpdates(JSON.parse(body))).toEqual([
      {
        providerMessageId: "wamid.1",
        status: "delivered",
        at: new Date(1797000000 * 1000),
        errorCode: null,
      },
      {
        providerMessageId: "wamid.2",
        status: "failed",
        at: new Date(1797000060 * 1000),
        errorCode: "provider_131026",
      },
    ]);
    for (const junk of [null, 1, "x", {}, { entry: "x" }, { entry: [{}] }])
      expect(parseStatusUpdates(junk)).toEqual([]);
  });

  it("the route never logs", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(
      "src/app/api/webhooks/whatsapp/route.ts",
      "utf8",
    );
    expect(source).not.toMatch(/console\.\w+\(/);
    expect(source.indexOf("signatureValid(")).toBeLessThan(
      source.indexOf("JSON.parse("),
    );
  });
});
