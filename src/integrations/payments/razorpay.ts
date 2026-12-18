import { createHash } from "node:crypto";
import {
  hmacMatches,
  parseRazorpayStyleWebhook,
  type GatewayPayment,
  type GatewayResult,
  type PaymentGateway,
  type SettlementLine,
} from "./types";

/**
 * Razorpay (Phase 49, ADR-0057): Orders API for the amount, Standard Checkout in the browser, HMAC-signed checkout
 * result and webhooks, refunds and the monthly settlement report. Keys come only from the environment; `rzp_test_`
 * keys run in test mode. Bodies and provider error text are never logged or kept.
 */
type Config = {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

const STATUS: Record<string, GatewayPayment["status"]> = {
  created: "created",
  authorized: "authorized",
  captured: "captured",
  refunded: "refunded",
  failed: "failed",
};

export class RazorpayGateway implements PaymentGateway {
  readonly kind = "razorpay" as const;
  readonly mode: "test" | "live";
  readonly publicKey: string;
  private readonly base: string;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: Config) {
    this.mode = config.keyId.startsWith("rzp_live_") ? "live" : "test";
    this.publicKey = config.keyId;
    this.base = (config.baseUrl ?? "https://api.razorpay.com/v1").replace(
      /\/$/,
      "",
    );
    this.auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
  ): Promise<GatewayResult<T>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: this.auth,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    if (response.status === 401 || response.status === 403)
      return { ok: false, code: "unauthorised", retryable: false };
    if (response.status === 429 || response.status >= 500)
      return {
        ok: false,
        code: `http_${response.status}`,
        retryable: true,
      };
    if (!response.ok)
      return { ok: false, code: `http_${response.status}`, retryable: false };
    try {
      return { ok: true, value: (await response.json()) as T };
    } catch {
      return { ok: false, code: "bad_response", retryable: true };
    }
  }

  async createOrder(input: { amountPaise: number; receipt: string }) {
    const r = await this.call<{ id?: unknown }>("POST", "/orders", {
      amount: input.amountPaise,
      currency: "INR",
      receipt: input.receipt.slice(0, 40),
    });
    if (!r.ok) return r;
    return typeof r.value.id === "string"
      ? { ok: true as const, value: { orderId: r.value.id } }
      : { ok: false as const, code: "bad_response", retryable: false };
  }

  checkoutSignatureValid(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }) {
    return hmacMatches(
      this.config.keySecret,
      `${input.orderId}|${input.paymentId}`,
      input.signature,
    );
  }

  webhookSignatureValid(raw: Uint8Array, signature: string | null) {
    return hmacMatches(this.config.webhookSecret, raw, signature);
  }

  parseWebhook(body: unknown, eventIdHeader: string | null) {
    const fallback = createHash("sha256")
      .update(JSON.stringify(body))
      .digest("hex")
      .slice(0, 64);
    return parseRazorpayStyleWebhook(body, eventIdHeader, fallback);
  }

  async fetchPayment(paymentId: string) {
    if (!/^[A-Za-z0-9_]{1,100}$/.test(paymentId))
      return { ok: false as const, code: "bad_id", retryable: false };
    const r = await this.call<{
      id?: unknown;
      order_id?: unknown;
      amount?: unknown;
      status?: unknown;
    }>("GET", `/payments/${paymentId}`);
    if (!r.ok) return r;
    const status = STATUS[String(r.value.status)];
    if (
      typeof r.value.id !== "string" ||
      typeof r.value.amount !== "number" ||
      !status
    )
      return { ok: false as const, code: "bad_response", retryable: false };
    return {
      ok: true as const,
      value: {
        paymentId: r.value.id,
        orderId: typeof r.value.order_id === "string" ? r.value.order_id : null,
        amountPaise: r.value.amount,
        status,
      },
    };
  }

  async refund(input: {
    paymentId: string;
    amountPaise: number;
    receipt: string;
  }) {
    const r = await this.call<{ id?: unknown }>(
      "POST",
      `/payments/${input.paymentId}/refund`,
      {
        amount: input.amountPaise,
        receipt: input.receipt.slice(0, 40),
        speed: "normal",
      },
    );
    if (!r.ok) return r;
    return typeof r.value.id === "string"
      ? { ok: true as const, value: { refundId: r.value.id } }
      : { ok: false as const, code: "bad_response", retryable: false };
  }

  async settlements(month: string) {
    const [year, mm] = month.split("-");
    const r = await this.call<{ items?: unknown }>(
      "GET",
      `/settlements/recon/combined?year=${Number(year)}&month=${Number(mm)}&count=1000`,
    );
    if (!r.ok) return r;
    const items = Array.isArray(r.value.items) ? r.value.items : [];
    const lines: SettlementLine[] = items.map((raw) => {
      const i = (raw ?? {}) as Record<string, unknown>;
      const type = String(i.type ?? "");
      const entityId = typeof i.entity_id === "string" ? i.entity_id : "";
      const n = (v: unknown) => (typeof v === "number" ? v : 0);
      return {
        kind: type === "payment" || type === "refund" ? type : "other",
        entityId,
        paymentId:
          type === "payment"
            ? entityId
            : typeof i.payment_id === "string"
              ? i.payment_id
              : null,
        amountPaise: n(i.amount),
        feePaise: n(i.fee),
        taxPaise: n(i.tax),
        settlementId:
          typeof i.settlement_id === "string" ? i.settlement_id : null,
        settledOn:
          typeof i.settled_at === "number"
            ? new Date(i.settled_at * 1000).toISOString().slice(0, 10)
            : null,
      };
    });
    return { ok: true as const, value: lines };
  }
}
