import { getEnv } from "@/lib/env";

/**
 * The key for the rate limit hashes. It reuses the deployment's AUTH_SECRET, which is required in staging and
 * production (env.ts), so it is never guessable there. Local development and tests may run without one, and
 * then a fixed key is fine because nothing real is being protected.
 */
export function rateLimitSecret(): string {
  return getEnv().AUTH_SECRET ?? "local-development-rate-limit-key";
}
