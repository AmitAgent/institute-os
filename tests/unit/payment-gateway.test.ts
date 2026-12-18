import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MockGateway } from "@/integrations/payments/mock";
import { RazorpayGateway } from "@/integrations/payments/razorpay";
import {
  hmacMatches,
  parseRazorpayStyleWebhook,
} from "@/integrations/payments/types";
import { EnvValidationError, parseEnv } from "@/lib/env";

/** Phase 49 (ADR-0057): signatures, webhook parsing, the Razorpay driver's requests and errors, env rules. */
const SECRET = "test_secret_value";
const hex = (message: string) =>
  createHmac("sha256", SECRET).update(message).digest("hex");

describe("signatures", () => {
  it("accepts the gateway's HMAC-SHA256 hex and nothing else", () => {
    const good = hex("order_1|pay_1");
    expect(hmacMatches(SECRET, "order_1|pay_1", good)).toBe(true);
    expect(hmacMatches(SECRET, "order_1|pay_2", good)).toBe(false);
    expect(hmacMatches("other", "order_1|pay_1", good)).toBe(false);
    expect(hmacMatches(SECRET, "order_1|pay_1", null)).toBe(false);
    expect(hmacMatches(SECRET, "order_1|pay_1", "zz")).toBe(false);
    expect(hmacMatches(SECRET, "order_1|pay_1", good.toUpperCase())).toBe(true);
  });

  it("checks checkout results and raw webhook bodies with their own secrets", () => {
    const gateway = new RazorpayGateway({
      keyId: "rzp_test_abcdef123456",
      keySecret: SECRET,
      webhookSecret: "webhook_secret_value",
    });
    expect(
      gateway.checkoutSignatureValid({
        orderId: "order_1",
        paymentId: "pay_1",
        signature: hex("order_1|pay_1"),
      }),
    ).toBe(true);
    const raw = new TextEncoder().encode('{"event":"payment.captured"}');
    const sig = createHmac("sha256", "webhook_secret_value")
      .update(raw)
      .digest("hex");
    expect(gateway.webhookSignatureValid(raw, sig)).toBe(true);
    expect(
      gateway.webhookSignatureValid(raw, hex('{"event":"payment.captured"}')),
    ).toBe(false);
  });
});

describe("webhook parsing", () => {
  it("keeps only ids, amounts and an error code: never the payer's details", () => {
    const event = parseRazorpayStyleWebhook(
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_ABC123",
              order_id: "order_XYZ789",
              amount: 100000,
              email: "payer@example.in",
              contact: "+919876543210",
              vpa: "payer@upi",
            },
          },
        },
      },
      "evt_1",
      "fallback",
    );
    expect(event).toEqual({
      type: "payment.captured",
      eventId: "evt_1",
      orderId: "order_XYZ789",
      paymentId: "pay_ABC123",
      amountPaise: 100000,
    });
    expect(
      parseRazorpayStyleWebhook(
        {
          event: "payment.failed",
          payload: {
            payment: {
              entity: {
                id: "pay_1",
                order_id: "order_1",
                error_code: "BAD_REQUEST_ERROR",
              },
            },
          },
        },
        null,
        "fallback",
      ),
    ).toEqual({
      type: "payment.failed",
      eventId: "fallback",
      orderId: "order_1",
      paymentId: "pay_1",
      code: "bad_request_error",
    });
  });

  it("refuses malformed events", () => {
    for (const body of [
      null,
      {},
      { event: "payment.captured" },
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: { id: "pay_1", order_id: "order_1", amount: 10.5 },
          },
        },
      },
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: { id: "pay 1;", order_id: "order_1", amount: 100 },
          },
        },
      },
      { event: "DROP TABLE" },
    ])
      expect(
        parseRazorpayStyleWebhook(body, "evt", "f"),
        JSON.stringify(body),
      ).toBeNull();
    expect(
      parseRazorpayStyleWebhook({ event: "settlement.processed" }, "evt", "f"),
    ).toEqual({ type: "other", eventId: "evt", name: "settlement.processed" });
  });
});

describe("Razorpay driver", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
  const make = (fetchImpl: typeof fetch, keyId = "rzp_test_abcdef123456") =>
    new RazorpayGateway({
      keyId,
      keySecret: SECRET,
      webhookSecret: "webhook_secret_value",
      fetchImpl,
    });

  it("creates an order for the server's amount with basic auth, in test mode for test keys", async () => {
    calls.length = 0;
    const gateway = make(reply(200, { id: "order_ABC" }));
    expect(gateway.mode).toBe("test");
    expect(make(reply(200, {}), "rzp_live_abcdef123456").mode).toBe("live");
    expect(gateway.publicKey).toBe("rzp_test_abcdef123456");
    expect(
      await gateway.createOrder({
        amountPaise: 123456,
        receipt: "x".repeat(50),
      }),
    ).toEqual({ ok: true, value: { orderId: "order_ABC" } });
    expect(calls[0]!.url).toBe("https://api.razorpay.com/v1/orders");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      amount: 123456,
      currency: "INR",
      receipt: "x".repeat(40),
    });
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe(
      `Basic ${Buffer.from(`rzp_test_abcdef123456:${SECRET}`).toString("base64")}`,
    );
  });

  it("maps failures to codes only", async () => {
    expect(
      await make(reply(401, { error: { description: "secret" } })).createOrder({
        amountPaise: 1,
        receipt: "r",
      }),
    ).toEqual({
      ok: false,
      code: "unauthorised",
      retryable: false,
    });
    expect(
      await make(reply(503, {})).refund({
        paymentId: "pay_1",
        amountPaise: 1,
        receipt: "r",
      }),
    ).toEqual({
      ok: false,
      code: "http_503",
      retryable: true,
    });
    const down = (async () => {
      throw new Error("ECONNRESET with private detail");
    }) as typeof fetch;
    expect(await make(down).fetchPayment("pay_1")).toEqual({
      ok: false,
      code: "network",
      retryable: true,
    });
    expect(await make(reply(200, {})).fetchPayment("../../orders")).toEqual({
      ok: false,
      code: "bad_id",
      retryable: false,
    });
  });

  it("reads a payment's status and the month's settlement report", async () => {
    expect(
      await make(
        reply(200, {
          id: "pay_1",
          order_id: "order_1",
          amount: 500,
          status: "captured",
        }),
      ).fetchPayment("pay_1"),
    ).toEqual({
      ok: true,
      value: {
        paymentId: "pay_1",
        orderId: "order_1",
        amountPaise: 500,
        status: "captured",
      },
    });
    calls.length = 0;
    const lines = await make(
      reply(200, {
        items: [
          {
            type: "payment",
            entity_id: "pay_1",
            amount: 500,
            fee: 10,
            tax: 2,
            settlement_id: "setl_1",
            settled_at: 1765929600,
          },
          {
            type: "refund",
            entity_id: "rfnd_1",
            payment_id: "pay_2",
            amount: 100,
            fee: 0,
            tax: 0,
          },
        ],
      }),
    ).settlements("2026-12");
    expect(calls[0]!.url).toContain(
      "/settlements/recon/combined?year=2026&month=12",
    );
    expect(lines.ok && lines.value).toEqual([
      {
        kind: "payment",
        entityId: "pay_1",
        paymentId: "pay_1",
        amountPaise: 500,
        feePaise: 10,
        taxPaise: 2,
        settlementId: "setl_1",
        settledOn: "2025-12-17",
      },
      {
        kind: "refund",
        entityId: "rfnd_1",
        paymentId: "pay_2",
        amountPaise: 100,
        feePaise: 0,
        taxPaise: 0,
        settlementId: null,
        settledOn: null,
      },
    ]);
  });
});

describe("mock gateway", () => {
  it("speaks the same signed shapes as the real one", async () => {
    const gateway = new MockGateway();
    const order = await gateway.createOrder({
      amountPaise: 1000,
      receipt: "r",
    });
    if (!order.ok) throw new Error("order");
    const paid = gateway.pay(order.value.orderId);
    expect(gateway.checkoutSignatureValid(paid)).toBe(true);
    const call = gateway.webhook("payment.captured", {
      id: paid.paymentId,
      order_id: paid.orderId,
      amount: 1000,
    });
    expect(gateway.webhookSignatureValid(call.raw, call.signature)).toBe(true);
    expect(gateway.webhookSignatureValid(call.raw, null)).toBe(false);
  });
});

describe("environment", () => {
  const url = "postgresql://u:p@localhost:5432/db";
  it("live keys need an explicit switch; the mock never runs in production; razorpay needs its keys", () => {
    const razorpay = {
      DATABASE_URL: url,
      PAYMENT_GATEWAY_DRIVER: "razorpay",
      RAZORPAY_KEY_SECRET: "secret_value_123",
      RAZORPAY_WEBHOOK_SECRET: "webhook_value_123",
    };
    expect(
      parseEnv({ ...razorpay, RAZORPAY_KEY_ID: "rzp_test_abcdef123456" })
        .PAYMENT_GATEWAY_DRIVER,
    ).toBe("razorpay");
    expect(() =>
      parseEnv({ ...razorpay, RAZORPAY_KEY_ID: "rzp_live_abcdef123456" }),
    ).toThrow(EnvValidationError);
    expect(
      parseEnv({
        ...razorpay,
        RAZORPAY_KEY_ID: "rzp_live_abcdef123456",
        PAYMENT_GATEWAY_LIVE: "true",
      }).PAYMENT_GATEWAY_LIVE,
    ).toBe(true);
    expect(() =>
      parseEnv({ DATABASE_URL: url, PAYMENT_GATEWAY_DRIVER: "razorpay" }),
    ).toThrow(EnvValidationError);
    expect(() =>
      parseEnv({
        DATABASE_URL: url,
        PAYMENT_GATEWAY_DRIVER: "mock",
        APP_ENV: "production",
        AUTH_SECRET: "x".repeat(40),
      }),
    ).toThrow(EnvValidationError);
    expect(parseEnv({ DATABASE_URL: url }).PAYMENT_GATEWAY_DRIVER).toBe("off");
  });
});
