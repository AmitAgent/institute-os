import "server-only";
import { getEnv } from "@/lib/env";
import { GrokTextProvider } from "./grok";
import { MockTextProvider } from "./mock";
import { offTextProvider, type TextProvider } from "./types";

export { MockTextProvider } from "./mock";
export {
  noThumbnailProvider,
  type ThumbnailProvider,
  type ThumbnailRequest,
  type ThumbnailResult,
} from "./thumbnail";
export {
  costMicroUsd,
  worstCaseMicroUsd,
  type TextPricing,
  type TextProvider,
  type TextRequest,
  type TextResult,
} from "./types";

const holder = globalThis as unknown as { __textProvider?: TextProvider };

/**
 * The configured text provider (ADR-0036). Under APP_ENV=test it is ALWAYS the mock, whatever the driver says, so no
 * test can reach a paid provider.
 */
export function getTextProvider(): TextProvider {
  if (holder.__textProvider) return holder.__textProvider;
  const env = getEnv();
  let provider: TextProvider;
  if (env.APP_ENV === "test" || env.AI_TEXT_DRIVER === "mock")
    provider = new MockTextProvider();
  else if (env.AI_TEXT_DRIVER === "grok")
    provider = new GrokTextProvider({
      apiKey: env.XAI_API_KEY!,
      model: env.XAI_MODEL!,
      baseUrl: env.XAI_BASE_URL,
      reasoningEffort: env.XAI_REASONING_EFFORT,
      pricing: {
        inputUsdPerMTok: env.XAI_INPUT_USD_PER_MTOK!,
        outputUsdPerMTok: env.XAI_OUTPUT_USD_PER_MTOK!,
      },
    });
  else provider = offTextProvider;
  holder.__textProvider = provider;
  return provider;
}

/** Tests only: put a particular provider in place (or clear it). */
export function setTextProviderForTests(provider: TextProvider | undefined) {
  holder.__textProvider = provider;
}
