import { getPaymentGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { handleGatewayWebhook } from "@/modules/finance/online";
import { acrossAllInstitutes, outcomeIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
/** Gateway webhook bodies are small; anything bigger is not one of them. */
const MAX_BODY = 256 * 1024;

/**
 * Payment gateway webhooks (Phase 49, ADR-0057). The HMAC of the RAW body (`X-Razorpay-Signature`) is checked before
 * the body is read; a bad or missing signature is 401. Each event is applied once (by its event id). Answers only the
 * outcome, and logs nothing from the body. No gateway configured: 404.
 */
async function handlePOST(request: Request) {
  const gateway = getPaymentGateway();
  if (gateway.kind === "off")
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
  const result = await handleGatewayWebhook(
    getDb(),
    gateway,
    raw,
    request.headers.get("x-razorpay-signature"),
    request.headers.get("x-razorpay-event-id"),
  );
  if (result.status === "unauthorized")
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: noStore },
    );
  if (result.status === "bad_request")
    return Response.json(
      { error: "bad_request" },
      { status: 400, headers: noStore },
    );
  return Response.json({ outcome: result.outcome }, { headers: noStore });
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: outcomeIsNot("unmatched", "ignored"),
});
