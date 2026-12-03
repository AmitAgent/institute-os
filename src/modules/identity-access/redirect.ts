export const SIGN_IN_PATH = "/sign-in";
export const DEFAULT_AFTER_SIGN_IN = "/admin";

/**
 * Only same-site relative paths may be used as a post-sign-in destination, so the sign-in page cannot be
 * turned into an open redirect (`?next=https://evil.example`, `//evil.example`, `/\evil.example`).
 */
export function safeNextPath(
  value: string | null | undefined,
  fallback: string = DEFAULT_AFTER_SIGN_IN,
): string {
  if (!value || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  // Never bounce back into the auth pages or the auth API.
  if (/^\/(sign-in|forgot-password|reset-password|api)(\/|\?|#|$)/.test(value))
    return fallback;
  return value;
}

export function signInUrl(nextPath?: string): string {
  const next = safeNextPath(nextPath, "");
  return next
    ? `${SIGN_IN_PATH}?next=${encodeURIComponent(next)}`
    : SIGN_IN_PATH;
}
