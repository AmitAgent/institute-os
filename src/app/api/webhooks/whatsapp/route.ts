import { createHash, timingSafeEqual } from "node:crypto";
import { getDb, withTenantScope } from "@/lib/db";
import { signatureValid } from "@/integrations/whatsapp/signature";
import {
  applyStatusUpdates,
  parseStatusUpdates,
} from "@/modules/notifications/deliveries";
import { loadServiceAccount } from "@/modules/service-accounts";
import { webhookInstitute } from "@/modules/tenancy/webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
/** Webhook bodies from the provider are small; anything bigger is not one of them. */
const MAX_BODY = 256 * 1024;

const sameSecret = (a: string, b: string) =>
  timingSafeEqual(
    createHash("sha256").update(a).digest(),
    createHash("sha256").update(b).digest(),
  );

const accountOf = (tenantId: string) =>
  withTenantScope(tenantId, () =>
    loadServiceAccount(getDb(), tenantId, "whatsapp"),
  );

/**
 * The provider's verification handshake (Phase 25B.2, ADR-0032): echoes `hub.challenge` only when `hub.verify_token`
 * matches the verify token of the institute whose host was called (constant time; ADR-0091). Not configured: 404.
 */
export async function GET(request: Request) {
  const institute = await webhookInstitute();
  if (institute instanceof Response) return institute;
  const token = (await accountOf(institute.id))?.verifyToken;
  if (!token) return new Response(null, { status: 404, headers: noStore });
  const url = new URL(request.url);
  const given = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (
    url.searchParams.get("hub.mode") !== "subscribe" ||
    !sameSecret(given, token) ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(challenge)
  )
    return new Response(null, { status: 403, headers: noStore });
  return new Response(challenge, {
    headers: { ...noStore, "Content-Type": "text/plain" },
  });
}

/**
 * Delivery status updates (Phase 25B.2, ADR-0032). The `X-Hub-Signature-256` HMAC of the RAW body is checked before
 * the body is parsed, with the app secret of the institute whose host was called (ADR-0091); a bad or missing signature is 401 and nothing is read. Updates only move deliveries forward;
 * unknown message ids are ignored. Answers counts only, and logs nothing from the body.
 */
export async function POST(request: Request) {
  const institute = await webhookInstitute();
  if (institute instanceof Response) return institute;
  const secret = (await accountOf(institute.id))?.appSecret;
  if (!secret)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BODY)
    return Response.json(
      { error: "too_large" },
      { status: 413, headers: noStore },
    );
  if (!signatureValid(raw, request.headers.get("x-hub-signature-256"), secret))
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: noStore },
    );
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return Response.json(
      { error: "bad_request" },
      { status: 400, headers: noStore },
    );
  }
  const result = await withTenantScope(institute.id, () =>
    applyStatusUpdates(getDb(), institute.id, parseStatusUpdates(body)),
  );
  return Response.json(result, { headers: noStore });
}
