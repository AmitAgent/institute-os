import { getDb } from "@/lib/db";
import { receiptInstitute } from "@/modules/finance/receipt-pdf";
import { requireApiPermission } from "@/modules/identity-access/context";
import { downloadMyChildReceipt } from "@/modules/parent-portal/receipt-download";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const notFound = () =>
  Response.json({ error: "not_found" }, { status: 404, headers: noStore });

/**
 * A parent downloads one of their child's receipts (Phase 19B, ADR-0026). Needs `portal.parent.access`; the access
 * layer decides whether this payment belongs to a child they may see with fees. Audited; never cached or stored.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ studentId: string; paymentId: string }> },
) {
  const result = await requireApiPermission("portal.parent.access");
  if (result instanceof Response) return result;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) return notFound();
  const { studentId, paymentId } = await params;
  const file = await downloadMyChildReceipt(
    getDb(),
    result.access,
    studentId,
    paymentId,
    receiptInstitute(tenant.config),
  );
  if (!file) return notFound();
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Content-Length": String(file.bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
