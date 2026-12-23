import "server-only";
import { getEnv } from "@/lib/env";
import { MockGateway } from "./mock";
import { RazorpayGateway } from "./razorpay";
import { offGateway, type PaymentGateway } from "./types";

export { MockGateway } from "./mock";
export {
  offGateway,
  type GatewayEvent,
  type GatewayPayment,
  type GatewayResult,
  type PaymentGateway,
  type SettlementLine,
} from "./types";

const holder = globalThis as unknown as { __paymentGateway?: PaymentGateway };

/**
 * The configured payment gateway (Phase 49, ADR-0057). Under APP_ENV=test it is ALWAYS the mock, so no test can reach
 * a real gateway. The mock keeps its orders in memory for the life of the server process.
 */
export function getPaymentGateway(): PaymentGateway {
  if (holder.__paymentGateway) return holder.__paymentGateway;
  const env = getEnv();
  let gateway: PaymentGateway;
  if (env.APP_ENV === "test" || env.PAYMENT_GATEWAY_DRIVER === "mock")
    gateway = new MockGateway();
  else if (env.PAYMENT_GATEWAY_DRIVER === "razorpay")
    gateway = new RazorpayGateway({
      keyId: env.RAZORPAY_KEY_ID!,
      keySecret: env.RAZORPAY_KEY_SECRET!,
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET!,
    });
  else gateway = offGateway;
  holder.__paymentGateway = gateway;
  return gateway;
}

const maintenanceHolder = globalThis as unknown as {
  __maintenanceGateway?: PaymentGateway;
};

/**
 * The gateway for the Institute OS recharge (ADR-0084): the provider's own account, separate from any institute's
 * fee gateway. Under APP_ENV=test it is always the mock.
 */
export function getMaintenanceGateway(): PaymentGateway {
  if (maintenanceHolder.__maintenanceGateway)
    return maintenanceHolder.__maintenanceGateway;
  const env = getEnv();
  let gateway: PaymentGateway;
  if (env.APP_ENV === "test" || env.MAINTENANCE_PAYMENT_DRIVER === "mock")
    gateway = new MockGateway();
  else if (env.MAINTENANCE_PAYMENT_DRIVER === "razorpay")
    gateway = new RazorpayGateway({
      keyId: env.MAINTENANCE_RAZORPAY_KEY_ID!,
      keySecret: env.MAINTENANCE_RAZORPAY_KEY_SECRET!,
      webhookSecret: env.MAINTENANCE_RAZORPAY_WEBHOOK_SECRET!,
    });
  else gateway = offGateway;
  maintenanceHolder.__maintenanceGateway = gateway;
  return gateway;
}

/** Tests only. */
export function setMaintenanceGatewayForTests(
  gateway: PaymentGateway | undefined,
) {
  maintenanceHolder.__maintenanceGateway = gateway;
}

/** Tests only: put a particular gateway in place (or clear it). */
export function setPaymentGatewayForTests(gateway: PaymentGateway | undefined) {
  holder.__paymentGateway = gateway;
}
