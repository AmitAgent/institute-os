import { getDb, withTenantScope } from "@/lib/db";
import { handleGatewayWebhook } from "@/modules/finance/online";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { webhookInstitute } from "@/modules/tenancy/webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
/** Gateway webhook bodies are small; anything bigger is not one of them. */
const MAX_BODY = 256 * 1024;
const refuse = (error: string, status: number) =>
  Response.json({ error }, { status, headers: noStore });

/**
 * Payment gateway webhooks (Phase 49, ADR-0057; per institute since Phase 79, ADR-0091). Each institute registers this
 * URL on its OWN host in its own gateway account: the host picks the institute, and the HMAC of the RAW body
 * (`X-Razorpay-Signature`) is checked with that institute's secret before the body is read. A bad or missing signature is
 * 401. Only that institute's orders and refunds can change. Each event is applied once. Answers only the outcome, and
 * logs nothing from the body. Unknown host or no gateway: 404.
 */
export async function POST(request: Request) {
  const institute = await webhookInstitute();
  if (institute instanceof Response) return institute;
  return withTenantScope(institute.id, async () => {
    const gateway = await paymentGatewayFor(getDb(), institute.id);
    if (gateway.kind === "off") return refuse("not_found", 404);
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_BODY) return refuse("too_large", 413);
    const result = await handleGatewayWebhook(
      getDb(),
      institute.id,
      gateway,
      raw,
      request.headers.get("x-razorpay-signature"),
      request.headers.get("x-razorpay-event-id"),
    );
    if (result.status === "unauthorized") return refuse("unauthorized", 401);
    if (result.status === "bad_request") return refuse("bad_request", 400);
    return Response.json({ outcome: result.outcome }, { headers: noStore });
  });
}
