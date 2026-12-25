import { isActiveInstituteDomain } from "@/modules/tenancy/domains";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const answer = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Caddy asks this before it gets an HTTPS certificate for a new address (`ask` in config/server/Caddyfile.example,
 * ADR-0099): 200 only for an active institute's own domain. Without it anyone could point any domain at the server and
 * use up the certificate limits.
 *
 * Only for Caddy itself, which calls it on this machine. Next.js puts the caller's address in X-Forwarded-For when there
 * is none, so a direct call has a loopback address there; through the proxy it is the visitor's, and gets a 404.
 */
export async function GET(request: Request) {
  const from = request.headers.get("x-forwarded-for");
  if (from !== null && !LOOPBACK.has(from)) return answer(404);
  const domain = new URL(request.url).searchParams.get("domain") ?? "";
  try {
    return answer((await isActiveInstituteDomain(domain)) ? 200 : 403);
  } catch {
    return answer(503);
  }
}
