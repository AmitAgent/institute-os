/**
 * Error tracking (Phase 58, ADR-0063). Next.js calls `onRequestError` for every error a page, route or action throws.
 * One JSON line goes to the server log: the route, the error's kind and its PostgreSQL code, the digest the person
 * saw, and the time. Never the message, the stack's values or the request body: database errors carry SQL
 * parameters (names, phone numbers). The host's log alert (see docs/operations/monitoring.md) counts these lines.
 */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> {
  const codeOf = (value: unknown): string | null =>
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof (value as { code: unknown }).code === "string"
      ? (value as { code: string }).code.slice(0, 20)
      : null;
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest: unknown }).digest).slice(0, 40)
      : null;
  console.error(
    JSON.stringify({
      level: "error",
      kind: "request_error",
      at: new Date().toISOString(),
      method: request.method,
      route: context.routePath,
      routeType: context.routeType,
      error: error instanceof Error ? error.name : "UnknownError",
      code: codeOf(error),
      digest,
    }),
  );
}
