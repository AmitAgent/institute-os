import "server-only";
import { getEnv } from "@/lib/env";
import { CloudWhatsApp } from "./cloud";
import { MockWhatsApp } from "./mock";
import { offProvider, type WhatsAppProvider } from "./types";

export type { SendResult, TemplateMessage, WhatsAppProvider } from "./types";

const holder = globalThis as unknown as { __whatsapp?: WhatsAppProvider };

export type WhatsAppAccount = { accessToken: string; phoneNumberId: string };

/**
 * The provider for one account (ADR-0032, ADR-0091): an institute's own, or the provider's for its reminders. No
 * account means off. Under APP_ENV=test it is ALWAYS the mock, whatever the driver says, so no test can reach a real
 * provider. Business code uses `whatsAppFor(db, tenantId)` from the service-accounts module.
 */
export function getWhatsApp(account: WhatsAppAccount | null): WhatsAppProvider {
  if (holder.__whatsapp) return holder.__whatsapp;
  const env = getEnv();
  if (env.APP_ENV === "test" || env.WHATSAPP_DRIVER === "mock")
    return (holder.__whatsapp = new MockWhatsApp());
  if (env.WHATSAPP_DRIVER !== "cloud" || !account) return offProvider;
  return new CloudWhatsApp({
    accessToken: account.accessToken,
    phoneNumberId: account.phoneNumberId,
    apiVersion: env.WHATSAPP_API_VERSION,
  });
}

/** The provider's own number, for recharge reminders to owners only. Never used for an institute's messages. */
export function getMaintenanceWhatsApp(): WhatsAppProvider {
  const env = getEnv();
  return getWhatsApp(
    env.MAINTENANCE_WHATSAPP_ACCESS_TOKEN &&
      env.MAINTENANCE_WHATSAPP_PHONE_NUMBER_ID
      ? {
          accessToken: env.MAINTENANCE_WHATSAPP_ACCESS_TOKEN,
          phoneNumberId: env.MAINTENANCE_WHATSAPP_PHONE_NUMBER_ID,
        }
      : null,
  );
}

/** Tests only: put a particular provider in place (or clear it). */
export function setWhatsAppForTests(provider: WhatsAppProvider | undefined) {
  holder.__whatsapp = provider;
}
