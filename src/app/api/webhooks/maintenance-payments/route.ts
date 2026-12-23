import { getMaintenanceGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { handleRechargeWebhook } from "@/modules/maintenance/online";
import { acrossAllInstitutes, outcomeIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
const MAX_BODY = 256 * 1024;

/**
 * The provider gateway's webhook for online recharge payments (ADR-0084). The HMAC of the raw body is checked before
 * anything else; a bad or missing signature is 401. A captured payment makes its recharge once. Not set up: 404.
 */
async function handlePOST(request: Request) {
  const gateway = getMaintenanceGateway();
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
  const result = await handleRechargeWebhook(
    getDb(),
    gateway,
    raw,
    request.headers.get("x-razorpay-signature"),
    request.headers.get("x-razorpay-event-id"),
  );
  if (result.status !== "ok")
    return Response.json(
      { error: result.status },
      {
        status: result.status === "unauthorized" ? 401 : 400,
        headers: noStore,
      },
    );
  return Response.json({ outcome: result.outcome }, { headers: noStore });
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: outcomeIsNot("unknown_order"),
});
