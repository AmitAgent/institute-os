import type {
  TextPricing,
  TextProvider,
  TextRequest,
  TextResult,
} from "./types";

export type GrokConfig = {
  apiKey: string;
  model: string;
  baseUrl: string;
  pricing: TextPricing;
  reasoningEffort?: "none" | "low" | "medium" | "high";
};

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/**
 * xAI Grok adapter (Phase 29B, ADR-0036): the chat completions endpoint. Grok is only the first provider (README
 * §28.1); nothing outside this file knows it. The key is the institute's own (ADR-0091). Disabled unless
 * AI_TEXT_DRIVER=grok; tests pass a fake fetcher, so no test can reach the real API. Rate limits, server errors and
 * network failures may be retried; any other refusal may not. The provider's error text is never kept, only a code.
 */
export class GrokTextProvider implements TextProvider {
  readonly kind = "grok" as const;
  readonly model: string;
  readonly pricing: TextPricing;
  constructor(
    private readonly config: GrokConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {
    this.model = config.model;
    this.pricing = config.pricing;
  }

  async generate(request: TextRequest): Promise<TextResult> {
    let response: Response;
    try {
      response = await this.fetcher(
        `${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.config.model,
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.prompt },
            ],
            max_tokens: request.maxOutputTokens,
            temperature: request.temperature ?? 0.4,
            stream: false,
            ...(this.config.reasoningEffort
              ? { reasoning_effort: this.config.reasoningEffort }
              : {}),
          }),
          signal: AbortSignal.timeout(60_000),
        },
      );
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    if (response.status === 429)
      return { ok: false, code: "rate_limited", retryable: true };
    if (response.status >= 500)
      return { ok: false, code: "provider_error", retryable: true };
    if (response.status === 401 || response.status === 403)
      return { ok: false, code: "bad_credentials", retryable: false };
    if (!response.ok)
      return {
        ok: false,
        code: `rejected_${response.status}`,
        retryable: false,
      };
    const body = (await response.json().catch(() => null)) as {
      model?: unknown;
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    } | null;
    const text = body?.choices?.[0]?.message?.content;
    const inputTokens = body?.usage?.prompt_tokens;
    const outputTokens = body?.usage?.completion_tokens;
    if (
      typeof text !== "string" ||
      !Number.isInteger(inputTokens) ||
      !Number.isInteger(outputTokens) ||
      (inputTokens as number) < 0 ||
      (outputTokens as number) < 0
    )
      return { ok: false, code: "bad_response", retryable: true };
    return {
      ok: true,
      text,
      inputTokens: inputTokens as number,
      outputTokens: outputTokens as number,
      model:
        typeof body?.model === "string" && body.model.length <= 100
          ? body.model
          : this.config.model,
    };
  }
}
