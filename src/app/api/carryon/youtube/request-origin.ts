import "server-only";
import { getEnv } from "@/lib/env";

/**
 * This institute's own address, from the Host header the tenancy layer already resolved (ADR-0003). HTTPS everywhere
 * except local and test. Used for the OAuth redirect URI, which must be registered in Google Cloud per host.
 */
export function requestOrigin(request: Request): string | null {
  const host = request.headers.get("host");
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null;
  const local = ["local", "test"].includes(getEnv().APP_ENV);
  return `${local ? "http" : "https"}://${host.toLowerCase()}`;
}

/** Where the YouTube screen is, with an outcome for it to show. */
export function backToScreen(
  origin: string,
  outcome: { connected?: true; error?: string },
): URL {
  const url = new URL("/admin/carryon/youtube", origin);
  if (outcome.connected) url.searchParams.set("connected", "1");
  if (outcome.error) url.searchParams.set("error", outcome.error);
  return url;
}
