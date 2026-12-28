import { getDb } from "@/lib/db";
import {
  getRequestMaintenance,
  requireApiPermission,
} from "@/modules/identity-access/context";
import { mySlip } from "@/modules/salary";
import { slipResponse } from "../../../../salary/slips/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The signed-in person's own salary slip (ADR-0109). Someone else's id answers 404, whatever permissions they have. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ salaryId: string }> },
) {
  const result = await requireApiPermission("portal.admin.access");
  if (result instanceof Response) return result;
  // The portal itself stays open while the institute is blocked; salary does not (ADR-0062).
  if ((await getRequestMaintenance())?.state === "blocked")
    return Response.json(
      { error: "recharge_required" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  const { access } = result;
  const { salaryId } = await params;
  return slipResponse(access, await mySlip(getDb(), access, salaryId), true);
}
