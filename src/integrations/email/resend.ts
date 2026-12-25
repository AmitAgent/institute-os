import { createHash } from "node:crypto";
import type { EmailMessage, SendResult } from "./types";

/**
 * Resend (https://resend.com/docs/api-reference/emails/send-email), over plain HTTPS: no SDK. Never logs, and never puts
 * the address, the text or Resend's own words in an error: only a short code.
 */
export type ResendConfig = {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
};

export async function sendWithResend(
  config: ResendConfig,
  message: EmailMessage & { from: string },
): Promise<SendResult> {
  const send = config.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(
      `${config.baseUrl ?? "https://api.resend.com"}/emails`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          // The same message sent again within 24 hours (a retry after a timeout) arrives once.
          "Idempotency-Key": createHash("sha256")
            .update(JSON.stringify([message.to, message.subject, message.text]))
            .digest("hex"),
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
        signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
      },
    );
  } catch {
    return { ok: false, code: "network_error", retryable: true };
  }
  const body = (await response.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
  };
  if (response.ok) return { ok: true, providerMessageId: body.id ?? "unknown" };
  const code = /^[a-z_]{1,60}$/.test(body.name ?? "")
    ? body.name!
    : `http_${response.status}`;
  return {
    ok: false,
    code,
    // A used-up quota answers 429 too, but trying again at once cannot help.
    retryable:
      response.status >= 500 ||
      (response.status === 429 && !code.endsWith("_quota_exceeded")),
  };
}
