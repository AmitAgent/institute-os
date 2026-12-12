/**
 * WhatsApp provider interface (Phase 25A.2, ADR-0032). Business code sends approved *template* messages only, and
 * receives either the provider's message id or an error code with whether a retry may help. Implementations never log
 * the number or the parameters.
 */
export type TemplateMessage = {
  /** Digits only, with country code, e.g. 919876543210. */
  to: string;
  template: string;
  language: string;
  /** The template's body parameters, in order. */
  parameters: string[];
};

export type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; code: string; retryable: boolean };

export interface WhatsAppProvider {
  readonly kind: "off" | "mock" | "cloud";
  sendTemplate(message: TemplateMessage): Promise<SendResult>;
}

/** Used when WHATSAPP_DRIVER is off: nothing leaves the server, and the delivery says why. */
export const offProvider: WhatsAppProvider = {
  kind: "off",
  async sendTemplate() {
    return { ok: false, code: "channel_off", retryable: false };
  },
};
