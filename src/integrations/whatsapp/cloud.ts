import type { SendResult, TemplateMessage, WhatsAppProvider } from "./types";

export type CloudConfig = {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
};

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/**
 * WhatsApp Cloud API adapter (Meta Graph API, template messages). Disabled unless WHATSAPP_DRIVER=cloud with
 * credentials (ADR-0032); tests pass a fake fetcher, so no test can reach the real API. Rate limits (429) and server
 * errors (5xx) and network failures may be retried; any other refusal may not. The provider's error text is never
 * kept, only a code.
 */
export class CloudWhatsApp implements WhatsAppProvider {
  readonly kind = "cloud" as const;
  constructor(
    private readonly config: CloudConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  async sendTemplate(message: TemplateMessage): Promise<SendResult> {
    const url = `https://graph.facebook.com/${this.config.apiVersion}/${encodeURIComponent(this.config.phoneNumberId)}/messages`;
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: message.to,
          type: "template",
          template: {
            name: message.template,
            language: { code: message.language },
            components: message.parameters.length
              ? [
                  {
                    type: "body",
                    parameters: message.parameters.map((text) => ({
                      type: "text",
                      text,
                    })),
                  },
                ]
              : [],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    if (response.status === 429)
      return { ok: false, code: "rate_limited", retryable: true };
    if (response.status >= 500)
      return { ok: false, code: "provider_error", retryable: true };
    if (!response.ok)
      return {
        ok: false,
        code: `rejected_${response.status}`,
        retryable: false,
      };
    const body = (await response.json().catch(() => null)) as {
      messages?: { id?: unknown }[];
    } | null;
    const id = body?.messages?.[0]?.id;
    if (typeof id !== "string" || id.length === 0 || id.length > 200)
      return { ok: false, code: "bad_response", retryable: true };
    return { ok: true, providerMessageId: id };
  }
}
