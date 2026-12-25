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
 * The text model on one institute's own key (ADR-0036, ADR-0091). The model and its prices are the deployment's; no key
 * means off. Under APP_ENV=test it is ALWAYS the mock, whatever the driver says, so no test can reach a paid provider.
 * Business code uses `textProviderFor(db, tenantId)` from the service-accounts module.
 */
export function getTextProvider(
  account: { apiKey: string } | null,
): TextProvider {
  if (holder.__textProvider) return holder.__textProvider;
  const env = getEnv();
  if (env.APP_ENV === "test" || env.AI_TEXT_DRIVER === "mock")
    return (holder.__textProvider = new MockTextProvider());
  if (env.AI_TEXT_DRIVER !== "grok" || !account) return offTextProvider;
  return new GrokTextProvider({
    apiKey: account.apiKey,
    model: env.XAI_MODEL!,
    baseUrl: env.XAI_BASE_URL,
    reasoningEffort: env.XAI_REASONING_EFFORT,
    pricing: {
      inputUsdPerMTok: env.XAI_INPUT_USD_PER_MTOK!,
      outputUsdPerMTok: env.XAI_OUTPUT_USD_PER_MTOK!,
    },
  });
}

/** Tests only: put a particular provider in place (or clear it). */
export function setTextProviderForTests(provider: TextProvider | undefined) {
  holder.__textProvider = provider;
}
