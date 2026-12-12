import { randomUUID } from "node:crypto";
import type { EmailMessage, EmailProvider, SendResult } from "./types";

/** In-memory email for development and tests (Phase 26B). Records what would have been sent; can fail on request. */
export class MockEmail implements EmailProvider {
  readonly kind = "mock" as const;
  readonly sent: (EmailMessage & { providerMessageId: string })[] = [];
  private planned: { code: string; retryable: boolean }[] = [];

  failNext(code: string, retryable: boolean, times = 1) {
    for (let i = 0; i < times; i += 1) this.planned.push({ code, retryable });
  }
  reset() {
    this.sent.length = 0;
    this.planned = [];
  }

  async send(message: EmailMessage): Promise<SendResult> {
    const plan = this.planned.shift();
    if (plan) return { ok: false, ...plan };
    const providerMessageId = `email.mock.${randomUUID()}`;
    this.sent.push({ ...message, providerMessageId });
    return { ok: true, providerMessageId };
  }
}
