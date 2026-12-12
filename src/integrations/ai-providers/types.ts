/**
 * Text model provider interface (Phase 29B, ADR-0036, README §28.1, §34.3). Business code never names a vendor: it
 * asks for text and gets text plus token counts, or an error code and whether a retry may help. Implementations never
 * log or keep the prompt or the answer, and never keep a provider's raw error text.
 */
export type TextRequest = {
  /** Instructions. Never put private ERP data here (the CarryON boundary makes that impossible from CarryON code). */
  system: string;
  prompt: string;
  /** Hard cap on the answer; also what the budget reserves for the answer. */
  maxOutputTokens: number;
  temperature?: number;
};

export type TextResult =
  | {
      ok: true;
      text: string;
      inputTokens: number;
      outputTokens: number;
      model: string;
    }
  | { ok: false; code: string; retryable: boolean };

/** Price per million tokens in US dollars, as configured for this deployment. */
export type TextPricing = { inputUsdPerMTok: number; outputUsdPerMTok: number };

export interface TextProvider {
  readonly kind: "off" | "mock" | "grok";
  readonly model: string;
  readonly pricing: TextPricing;
  generate(request: TextRequest): Promise<TextResult>;
}

/** Cost in micro US dollars, rounded up so spend is never under-counted. */
export function costMicroUsd(
  pricing: TextPricing,
  inputTokens: number,
  outputTokens: number,
): number {
  return Math.ceil(
    inputTokens * pricing.inputUsdPerMTok +
      outputTokens * pricing.outputUsdPerMTok,
  );
}

/**
 * The most a request can cost, before it is sent: input counted as one token per two characters (real tokenisers give
 * fewer, about one per four in English) plus a margin, and the full output cap.
 */
export function worstCaseMicroUsd(
  pricing: TextPricing,
  request: TextRequest,
): number {
  const inputTokens =
    Math.ceil((request.system.length + request.prompt.length) / 2) + 32;
  return costMicroUsd(pricing, inputTokens, request.maxOutputTokens);
}

/** Used when AI_TEXT_DRIVER is off: nothing leaves the server. */
export const offTextProvider: TextProvider = {
  kind: "off",
  model: "none",
  pricing: { inputUsdPerMTok: 0, outputUsdPerMTok: 0 },
  async generate() {
    return { ok: false, code: "provider_off", retryable: false };
  },
};
