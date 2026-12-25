import "server-only";
import {
  getTextProvider,
  type TextProvider,
} from "@/integrations/ai-providers";
import {
  getPaymentGateway,
  type PaymentGateway,
} from "@/integrations/payments";
import { getWhatsApp, type WhatsAppProvider } from "@/integrations/whatsapp";
import type { Database } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { loadServiceAccount } from "./index";

/**
 * The provider that acts for ONE institute, on that institute's own account (Phase 79, ADR-0091). The deployment's
 * driver switches a service on or off for everyone (and to the in-memory mock locally); with the real driver an
 * institute without an account gets "off". Under APP_ENV=test it is always the mock.
 */
const real = (driver: string, name: string) =>
  getEnv().APP_ENV !== "test" && driver === name;

export async function whatsAppFor(
  db: Database,
  tenantId: string,
): Promise<WhatsAppProvider> {
  return getWhatsApp(
    real(getEnv().WHATSAPP_DRIVER, "cloud")
      ? await loadServiceAccount(db, tenantId, "whatsapp")
      : null,
  );
}

export async function textProviderFor(
  db: Database,
  tenantId: string,
): Promise<TextProvider> {
  return getTextProvider(
    real(getEnv().AI_TEXT_DRIVER, "grok")
      ? await loadServiceAccount(db, tenantId, "ai")
      : null,
  );
}

export async function paymentGatewayFor(
  db: Database,
  tenantId: string,
): Promise<PaymentGateway> {
  return getPaymentGateway(
    real(getEnv().PAYMENT_GATEWAY_DRIVER, "razorpay")
      ? await loadServiceAccount(db, tenantId, "payments")
      : null,
  );
}
