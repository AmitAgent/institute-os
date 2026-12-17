import { randomUUID } from "node:crypto";
import {
  hmacHex,
  hmacMatches,
  parseRazorpayStyleWebhook,
  type GatewayPayment,
  type PaymentGateway,
  type SettlementLine,
} from "./types";

/**
 * In-memory payment gateway for development and tests (Phase 49). Speaks the same signed shapes as the real one, so the
 * whole flow (order, checkout signature, webhook, refund, settlement report) runs without money or network. Never
 * allowed in staging or production (env check).
 */
export const MOCK_KEY_SECRET = "mock-gateway-key-secret";
export const MOCK_WEBHOOK_SECRET = "mock-gateway-webhook-secret";

type Order = { id: string; amountPaise: number };

export class MockGateway implements PaymentGateway {
  readonly kind = "mock" as const;
  readonly mode = "test" as const;
  readonly publicKey = "mock_key";
  readonly orders = new Map<string, Order>();
  readonly payments = new Map<string, GatewayPayment>();
  readonly refunds: {
    refundId: string;
    paymentId: string;
    amountPaise: number;
    receipt: string;
  }[] = [];
  readonly settled: SettlementLine[] = [];
  private planned: { code: string; retryable: boolean }[] = [];

  /** The next gateway call fails with this code. */
  failNext(code: string, retryable: boolean) {
    this.planned.push({ code, retryable });
  }
  private fail() {
    const plan = this.planned.shift();
    return plan ? ({ ok: false, ...plan } as const) : null;
  }

  async createOrder(input: { amountPaise: number; receipt: string }) {
    const failed = this.fail();
    if (failed) return failed;
    const id = `order_mock${randomUUID().replaceAll("-", "").slice(0, 14)}`;
    this.orders.set(id, { id, amountPaise: input.amountPaise });
    return { ok: true as const, value: { orderId: id } };
  }

  /** The browser's side: the payer pays the order; returns what checkout hands back, signed. */
  pay(
    orderId: string,
    options: { capture?: boolean; amountPaise?: number } = {},
  ) {
    const order = this.orders.get(orderId);
    if (!order) throw new Error("no such mock order");
    const paymentId = `pay_mock${randomUUID().replaceAll("-", "").slice(0, 14)}`;
    const amountPaise = options.amountPaise ?? order.amountPaise;
    this.payments.set(paymentId, {
      paymentId,
      orderId,
      amountPaise,
      status: options.capture === false ? "authorized" : "captured",
    });
    return {
      orderId,
      paymentId,
      signature: hmacHex(MOCK_KEY_SECRET, `${orderId}|${paymentId}`),
    };
  }

  /** A signed webhook call, as the gateway would send it. */
  webhook(
    event: string,
    entity: Record<string, unknown>,
    eventId = `evt_mock${randomUUID().replaceAll("-", "").slice(0, 14)}`,
  ) {
    const key = event.startsWith("refund.") ? "refund" : "payment";
    const raw = new TextEncoder().encode(
      JSON.stringify({ event, payload: { [key]: { entity } } }),
    );
    return { raw, signature: hmacHex(MOCK_WEBHOOK_SECRET, raw), eventId };
  }

  /** Marks a captured payment as settled to the bank, for the reconciliation report. */
  settle(paymentId: string, on: string, feePaise = 0) {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error("no such mock payment");
    this.settled.push({
      kind: "payment",
      entityId: paymentId,
      paymentId,
      amountPaise: p.amountPaise,
      feePaise,
      taxPaise: 0,
      settlementId: "setl_mock1",
      settledOn: on,
    });
  }

  checkoutSignatureValid(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }) {
    return hmacMatches(
      MOCK_KEY_SECRET,
      `${input.orderId}|${input.paymentId}`,
      input.signature,
    );
  }
  webhookSignatureValid(raw: Uint8Array, signature: string | null) {
    return hmacMatches(MOCK_WEBHOOK_SECRET, raw, signature);
  }
  parseWebhook(body: unknown, eventIdHeader: string | null) {
    return parseRazorpayStyleWebhook(
      body,
      eventIdHeader,
      `evt_${randomUUID()}`,
    );
  }
  async fetchPayment(paymentId: string) {
    const failed = this.fail();
    if (failed) return failed;
    const p = this.payments.get(paymentId);
    return p
      ? { ok: true as const, value: { ...p } }
      : { ok: false as const, code: "http_404", retryable: false };
  }
  async refund(input: {
    paymentId: string;
    amountPaise: number;
    receipt: string;
  }) {
    const failed = this.fail();
    if (failed) return failed;
    const refundId = `rfnd_mock${randomUUID().replaceAll("-", "").slice(0, 14)}`;
    this.refunds.push({ refundId, ...input });
    return { ok: true as const, value: { refundId } };
  }
  async settlements(month: string) {
    const failed = this.fail();
    if (failed) return failed;
    return {
      ok: true as const,
      value: this.settled.filter((s) => s.settledOn?.startsWith(month)),
    };
  }
}
