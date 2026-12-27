import { getEnv } from "@/lib/env";
import { bearerMatches } from "@/jobs/auth";

export const noStore = { "Cache-Control": "no-store" };

/**
 * The render worker's credential (Phase 37, ADR-0044). Returns a response to send back when the request may not go
 * on: 404 when no WORKER_TOKEN is set, 401 for a wrong token.
 */
export function workerRefusal(request: Request): Response | null {
  const token = getEnv().WORKER_TOKEN;
  if (!token)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  if (!bearerMatches(request.headers.get("authorization"), token))
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: noStore },
    );
  return null;
}

/** Mock storage links are relative to this app; the worker needs them at the address it called. */
export function absolute(url: string, request: Request): string {
  const base = new URL(request.url);
  const host = request.headers.get("host");
  return new URL(
    url,
    host ? `${base.protocol}//${host}` : base.origin,
  ).toString();
}
