import { randomUUID } from "node:crypto";
import type { SendResult, TemplateMessage, WhatsAppProvider } from "./types";

/**
 * In-memory provider for development and tests (ADR-0032). Records what would have been sent; can be told to fail or
 * throw on the next sends. Nothing leaves the process.
 */
export class MockWhatsApp implements WhatsAppProvider {
  readonly kind = "mock" as const;
  readonly sent: (TemplateMessage & { providerMessageId: string })[] = [];
  private planned: ({ code: string; retryable: boolean } | "throw")[] = [];

  /** The next `times` sends fail with this code. */
  failNext(code: string, retryable: boolean, times = 1) {
    for (let i = 0; i < times; i += 1) this.planned.push({ code, retryable });
  }
  /** The next send throws (a provider SDK or network crash). */
  throwNext() {
    this.planned.push("throw");
  }
  reset() {
    this.sent.length = 0;
    this.planned = [];
  }

  async sendTemplate(message: TemplateMessage): Promise<SendResult> {
    const plan = this.planned.shift();
    if (plan === "throw") throw new Error("mock provider crashed");
    if (plan) return { ok: false, ...plan };
    const providerMessageId = `wamid.mock.${randomUUID()}`;
    this.sent.push({ ...message, providerMessageId });
    return { ok: true, providerMessageId };
  }
}
