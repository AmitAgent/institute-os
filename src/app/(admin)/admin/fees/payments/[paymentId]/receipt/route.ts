import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { downloadReceipt } from "@/modules/finance/receipt-pdf";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * The receipt PDF for a payment (Phase 18A.2, ADR-0022). Needs `fees.read` and the payment's branch. Every download
 * is audited. Built on demand from stored data and never cached or stored.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ paymentId: string }> },
) {
  const result = await requireApiPermission("fees.read");
  if (result instanceof Response) return result;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) {
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  }
  const { settings } = tenant.config;
  const place = [settings.city, settings.state, settings.postalCode]
    .filter(Boolean)
    .join(", ");
  const details = [
    settings.addressLine,
    place,
    [settings.contactPhone, settings.contactEmail].filter(Boolean).join(" · "),
  ].filter((line): line is string => Boolean(line));
  const { paymentId } = await params;
  const receipt = await downloadReceipt(getDb(), result.access, paymentId, {
    name: tenant.config.name,
    details,
    timeZone: settings.timezone,
  });
  if (!receipt) {
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  }
  return new Response(new Uint8Array(receipt.bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${receipt.fileName}"`,
      "Content-Length": String(receipt.bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
