import "server-only";
import { getEnv } from "@/lib/env";
import { CloudWhatsApp } from "./cloud";
import { MockWhatsApp } from "./mock";
import { offProvider, type WhatsAppProvider } from "./types";

export type { SendResult, TemplateMessage, WhatsAppProvider } from "./types";

const holder = globalThis as unknown as { __whatsapp?: WhatsAppProvider };

/**
 * The configured provider (ADR-0032). Under APP_ENV=test it is ALWAYS the mock, whatever the driver says, so no test
 * can reach a real provider.
 */
export function getWhatsApp(): WhatsAppProvider {
  if (holder.__whatsapp) return holder.__whatsapp;
  const env = getEnv();
  let provider: WhatsAppProvider;
  if (env.APP_ENV === "test" || env.WHATSAPP_DRIVER === "mock")
    provider = new MockWhatsApp();
  else if (env.WHATSAPP_DRIVER === "cloud")
    provider = new CloudWhatsApp({
      accessToken: env.WHATSAPP_ACCESS_TOKEN!,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
      apiVersion: env.WHATSAPP_API_VERSION,
    });
  else provider = offProvider;
  holder.__whatsapp = provider;
  return provider;
}

/** Tests only: put a particular provider in place (or clear it). */
export function setWhatsAppForTests(provider: WhatsAppProvider | undefined) {
  holder.__whatsapp = provider;
}
