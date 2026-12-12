import type { SendResult } from "@/integrations/whatsapp/types";

/**
 * Notification email (Phase 26B, ADR-0033): plain-text messages to guardians, behind a small interface so no vendor
 * reaches business code. Separate from the auth `Mailer` (password-reset links), which has stricter logging rules;
 * a real provider adapter will serve both. Implementations never log the address, the subject or the body.
 */
export type EmailMessage = { to: string; subject: string; text: string };

export type { SendResult };

export interface EmailProvider {
  readonly kind: "off" | "mock";
  send(message: EmailMessage): Promise<SendResult>;
}

/** EMAIL_DRIVER=off: nothing leaves the server, and the delivery says why. */
export const offEmail: EmailProvider = {
  kind: "off",
  async send() {
    return { ok: false, code: "channel_off", retryable: false };
  },
};
