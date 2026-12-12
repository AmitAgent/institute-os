import type {
  TextPricing,
  TextProvider,
  TextRequest,
  TextResult,
} from "./types";

/**
 * In-memory text provider for development and tests (Phase 29B). Answers "MOCK: <first words of the prompt>", counts
 * one token per four characters, and can be told to fail, throw or answer with given text. Nothing leaves the process.
 */
export class MockTextProvider implements TextProvider {
  readonly kind = "mock" as const;
  readonly model = "mock-text-1";
  readonly calls: TextRequest[] = [];
  private planned: (
    { fail: { code: string; retryable: boolean } } | { text: string } | "throw"
  )[] = [];

  constructor(
    readonly pricing: TextPricing = { inputUsdPerMTok: 1, outputUsdPerMTok: 2 },
  ) {}

  failNext(code: string, retryable: boolean, times = 1) {
    for (let i = 0; i < times; i += 1)
      this.planned.push({ fail: { code, retryable } });
  }
  throwNext() {
    this.planned.push("throw");
  }
  answerNext(text: string) {
    this.planned.push({ text });
  }
  reset() {
    this.calls.length = 0;
    this.planned = [];
  }

  async generate(request: TextRequest): Promise<TextResult> {
    this.calls.push(request);
    const plan = this.planned.shift();
    if (plan === "throw") throw new Error("mock text provider crashed");
    if (plan && "fail" in plan) return { ok: false, ...plan.fail };
    const text =
      plan && "text" in plan
        ? plan.text
        : `MOCK: ${request.prompt.split(/\s+/).slice(0, 8).join(" ")}`;
    const inputTokens = Math.ceil(
      (request.system.length + request.prompt.length) / 4,
    );
    const outputTokens = Math.min(
      Math.ceil(text.length / 4),
      request.maxOutputTokens,
    );
    return { ok: true, text, inputTokens, outputTokens, model: this.model };
  }
}
