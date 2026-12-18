import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Payment gateway interface (Phase 49, ADR-0057). Business code never names a vendor. Implementations never log or
 * keep a request or response body, card or UPI details, or the provider's raw error text: only error codes.
 */
export type GatewayResult<T> =
  { ok: true; value: T } | { ok: false; code: string; retryable: boolean };

export type GatewayPaymentStatus =
  "created" | "authorized" | "captured" | "refunded" | "failed";

export type GatewayPayment = {
  paymentId: string;
  orderId: string | null;
  amountPaise: number;
  status: GatewayPaymentStatus;
};

/** A webhook call, reduced to what the ERP needs. Anything else in the body is dropped. */
export type GatewayEvent =
  | {
      type: "payment.captured" | "order.paid";
      eventId: string;
      orderId: string;
      paymentId: string;
      amountPaise: number;
    }
  | {
      type: "payment.failed";
      eventId: string;
      orderId: string | null;
      paymentId: string;
      code: string;
    }
  | {
      type: "refund.processed" | "refund.failed";
      eventId: string;
      refundId: string;
      paymentId: string;
    }
  | { type: "other"; eventId: string; name: string };

/** One line of the gateway's settlement report for a month. */
export type SettlementLine = {
  kind: "payment" | "refund" | "other";
  entityId: string;
  paymentId: string | null;
  amountPaise: number;
  feePaise: number;
  taxPaise: number;
  settlementId: string | null;
  settledOn: string | null;
};

export interface PaymentGateway {
  readonly kind: "off" | "mock" | "razorpay";
  readonly mode: "test" | "live";
  /** Public key the browser's checkout needs; never the secret. */
  readonly publicKey: string | null;
  createOrder(input: {
    amountPaise: number;
    /** Our reference, at most 40 characters (the intent's id). */
    receipt: string;
  }): Promise<GatewayResult<{ orderId: string }>>;
  checkoutSignatureValid(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;
  webhookSignatureValid(raw: Uint8Array, signature: string | null): boolean;
  parseWebhook(
    body: unknown,
    eventIdHeader: string | null,
  ): GatewayEvent | null;
  fetchPayment(paymentId: string): Promise<GatewayResult<GatewayPayment>>;
  refund(input: {
    paymentId: string;
    amountPaise: number;
    /** Our refund id, sent so the gateway's dashboard and reports carry it. */
    receipt: string;
  }): Promise<GatewayResult<{ refundId: string }>>;
  settlements(month: string): Promise<GatewayResult<SettlementLine[]>>;
}

/** HMAC-SHA256 hex of `message` under `secret`, compared in constant time with `given`. */
export function hmacMatches(
  secret: string,
  message: string | Uint8Array,
  given: string | null,
): boolean {
  if (!given || !/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(given, "hex"));
}

export function hmacHex(secret: string, message: string | Uint8Array): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

const id = (v: unknown) =>
  typeof v === "string" && /^[A-Za-z0-9_]{1,100}$/.test(v) ? v : null;
const paise = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

/**
 * Razorpay's webhook shape (also produced by the mock): `{ event, payload: { payment: { entity }, refund: { entity } } }`.
 * Only ids, amounts and an error code are read.
 */
export function parseRazorpayStyleWebhook(
  body: unknown,
  eventIdHeader: string | null,
  fallbackEventId: string,
): GatewayEvent | null {
  const b = obj(body);
  const name = typeof b.event === "string" ? b.event : null;
  if (!name || !/^[a-z_.]{1,60}$/.test(name)) return null;
  const eventId = id(eventIdHeader) ?? fallbackEventId;
  const payload = obj(b.payload);
  const payment = obj(obj(payload.payment).entity);
  const refund = obj(obj(payload.refund).entity);
  if (name === "payment.captured" || name === "order.paid") {
    const orderId = id(payment.order_id);
    const paymentId = id(payment.id);
    const amountPaise = paise(payment.amount);
    if (!orderId || !paymentId || !amountPaise) return null;
    return { type: name, eventId, orderId, paymentId, amountPaise };
  }
  if (name === "payment.failed") {
    const paymentId = id(payment.id);
    if (!paymentId) return null;
    const raw =
      typeof payment.error_code === "string" ? payment.error_code : "";
    const code = raw
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "_")
      .slice(0, 60);
    return {
      type: name,
      eventId,
      orderId: id(payment.order_id),
      paymentId,
      code: /^[a-z0-9_]{1,60}$/.test(code) ? code : "payment_failed",
    };
  }
  if (name === "refund.processed" || name === "refund.failed") {
    const refundId = id(refund.id);
    const paymentId = id(refund.payment_id);
    if (!refundId || !paymentId) return null;
    return { type: name, eventId, refundId, paymentId };
  }
  return { type: "other", eventId, name };
}

/** Used when PAYMENT_GATEWAY_DRIVER is off: online payment is not offered. */
export const offGateway: PaymentGateway = {
  kind: "off",
  mode: "test",
  publicKey: null,
  async createOrder() {
    return { ok: false, code: "gateway_off", retryable: false };
  },
  checkoutSignatureValid: () => false,
  webhookSignatureValid: () => false,
  parseWebhook: () => null,
  async fetchPayment() {
    return { ok: false, code: "gateway_off", retryable: false };
  },
  async refund() {
    return { ok: false, code: "gateway_off", retryable: false };
  },
  async settlements() {
    return { ok: false, code: "gateway_off", retryable: false };
  },
};
