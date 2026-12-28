import "server-only";
import { getDb } from "@/lib/db";
import { receiptInstitute } from "@/modules/finance/receipt-pdf";
import type { AccessContext } from "@/modules/identity-access/policy";
import type { SalarySlip } from "@/modules/salary";
import { slipFileAfterAccessCheck } from "@/modules/salary/slip-pdf";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

const noStore = { "Cache-Control": "private, no-store" };

/** The PDF of a slip the route has already checked, or 404. Never cached. */
export async function slipResponse(
  access: AccessContext,
  slip: SalarySlip | null,
  own: boolean,
): Promise<Response> {
  const tenant = await getCurrentTenantResult();
  if (!slip || !tenant.ok)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  const { fileName, bytes } = await slipFileAfterAccessCheck(
    getDb(),
    access,
    slip,
    receiptInstitute(tenant.config),
    own,
  );
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Content-Length": String(bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
