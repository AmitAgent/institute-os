import "server-only";
import { getEnv } from "@/lib/env";
import { MockEmail } from "./mock";
import { offEmail, type EmailProvider } from "./types";

export type { EmailMessage, EmailProvider } from "./types";

const holder = globalThis as unknown as { __email?: EmailProvider };

/** The configured email provider (ADR-0033). Under APP_ENV=test it is ALWAYS the mock. */
export function getEmail(): EmailProvider {
  if (holder.__email) return holder.__email;
  const env = getEnv();
  const provider =
    env.APP_ENV === "test" || env.EMAIL_DRIVER === "mock"
      ? new MockEmail()
      : offEmail;
  holder.__email = provider;
  return provider;
}
