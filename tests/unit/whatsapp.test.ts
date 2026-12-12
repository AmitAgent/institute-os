import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { CloudWhatsApp } from "@/integrations/whatsapp/cloud";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import { signatureValid } from "@/integrations/whatsapp/signature";
import { offProvider } from "@/integrations/whatsapp/types";

const url = "postgresql://user:pass@localhost:5432/institute_os";
const message = {
  to: "919876543210",
  template: "fee_receipt",
  language: "en",
  parameters: ["R-000001", "₹1,500.00"],
};

describe("WhatsApp numbers (25A.2)", () => {
  it("reads Indian numbers in their usual shapes and refuses anything unclear", () => {
    for (const phone of [
      "98765 43210",
      "+91 98765-43210",
      "098765 43210",
      "91 9876543210",
      "(+91) 98765 43210",
    ])
      expect(toWhatsAppNumber(phone), phone).toBe("919876543210");
    expect(toWhatsAppNumber("+44 20 7946 0958")).toBe("442079460958");
    for (const phone of ["12345", "5876543210", "0011 22", "+0 123456789"])
      expect(toWhatsAppNumber(phone), phone).toBeNull();
  });
});

describe("providers", () => {
  it("off sends nothing and says why", async () => {
    expect(await offProvider.sendTemplate(message)).toEqual({
      ok: false,
      code: "channel_off",
      retryable: false,
    });
  });

  it("the mock records sends and fails or throws on request", async () => {
    const mock = new MockWhatsApp();
    const sent = await mock.sendTemplate(message);
    expect(sent.ok && sent.providerMessageId.startsWith("wamid.mock.")).toBe(
      true,
    );
    mock.failNext("rate_limited", true);
    expect(await mock.sendTemplate(message)).toEqual({
      ok: false,
      code: "rate_limited",
      retryable: true,
    });
    mock.throwNext();
    await expect(mock.sendTemplate(message)).rejects.toThrow();
    expect(mock.sent).toHaveLength(1);
  });

  it("the Cloud API adapter sends a template and maps refusals, against a fake fetcher only", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const reply =
      (status: number, body: unknown) =>
      async (u: string, init: RequestInit) => {
        calls.push({ url: u, init });
        return new Response(JSON.stringify(body), { status });
      };
    const config = {
      accessToken: "test-token",
      phoneNumberId: "1234567890",
      apiVersion: "v21.0",
    };
    const ok = new CloudWhatsApp(
      config,
      reply(200, { messages: [{ id: "wamid.ABC" }] }),
    );
    expect(await ok.sendTemplate(message)).toEqual({
      ok: true,
      providerMessageId: "wamid.ABC",
    });
    expect(calls[0]!.url).toBe(
      "https://graph.facebook.com/v21.0/1234567890/messages",
    );
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe("Bearer test-token");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      messaging_product: "whatsapp",
      to: "919876543210",
      type: "template",
      template: {
        name: "fee_receipt",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "R-000001" },
              { type: "text", text: "₹1,500.00" },
            ],
          },
        ],
      },
    });
    const outcome = async (status: number, body: unknown = {}) =>
      new CloudWhatsApp(config, reply(status, body)).sendTemplate(message);
    expect(await outcome(429)).toEqual({
      ok: false,
      code: "rate_limited",
      retryable: true,
    });
    expect(await outcome(503)).toEqual({
      ok: false,
      code: "provider_error",
      retryable: true,
    });
    expect(
      await outcome(400, { error: { message: "+91 98765 43210 invalid" } }),
    ).toEqual({
      ok: false,
      code: "rejected_400",
      retryable: false,
    });
    expect(await outcome(200, { messages: [] })).toEqual({
      ok: false,
      code: "bad_response",
      retryable: true,
    });
    const offline = new CloudWhatsApp(config, async () => {
      throw new TypeError("fetch failed");
    });
    expect(await offline.sendTemplate(message)).toEqual({
      ok: false,
      code: "network",
      retryable: true,
    });
  });
});

describe("webhook signature (25B.2)", () => {
  const secret = "app-secret-for-tests";
  const body = '{"entry":[]}';
  const sign = (b: string, s = secret) =>
    `sha256=${createHmac("sha256", s).update(b).digest("hex")}`;
  it("accepts only the HMAC of the raw body with the app secret", () => {
    expect(signatureValid(body, sign(body), secret)).toBe(true);
    expect(signatureValid(`${body} `, sign(body), secret)).toBe(false);
    expect(
      signatureValid(body, sign(body, "another-secret-value"), secret),
    ).toBe(false);
    expect(
      signatureValid(body, sign(body).replace("sha256=", "sha1="), secret),
    ).toBe(false);
    expect(signatureValid(body, null, secret)).toBe(false);
    expect(signatureValid(body, sign(body), undefined)).toBe(false);
    expect(signatureValid(body, "sha256=zz", secret)).toBe(false);
  });
});

describe("WhatsApp settings", () => {
  it("default off, mock refused in production, cloud needs every credential", () => {
    expect(parseEnv({ DATABASE_URL: url }).WHATSAPP_DRIVER).toBe("off");
    const prod = {
      DATABASE_URL: url,
      APP_ENV: "production",
      AUTH_SECRET: "x".repeat(32),
      AUTH_BASE_URL: "https://institute.example.in",
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "https://s3.example.in",
      S3_BUCKET: "bucket",
      S3_ACCESS_KEY_ID: "id",
      S3_SECRET_ACCESS_KEY: "secret",
    };
    expect(() => parseEnv({ ...prod, WHATSAPP_DRIVER: "mock" })).toThrow(
      /WHATSAPP_DRIVER/,
    );
    expect(() => parseEnv({ ...prod, WHATSAPP_DRIVER: "cloud" })).toThrow(
      /WHATSAPP_ACCESS_TOKEN/,
    );
    expect(
      parseEnv({
        ...prod,
        WHATSAPP_DRIVER: "cloud",
        WHATSAPP_ACCESS_TOKEN: "token",
        WHATSAPP_PHONE_NUMBER_ID: "1234567890",
        WHATSAPP_APP_SECRET: "a".repeat(16),
        WHATSAPP_VERIFY_TOKEN: "v".repeat(16),
      }).WHATSAPP_DRIVER,
    ).toBe("cloud");
  });

  it("the provider factory gives tests the mock whatever the driver says", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/integrations/whatsapp/index.ts", "utf8");
    expect(source).toContain(
      'env.APP_ENV === "test" || env.WHATSAPP_DRIVER === "mock"',
    );
    expect(source.indexOf('APP_ENV === "test"')).toBeLessThan(
      source.indexOf("new CloudWhatsApp"),
    );
  });
});
