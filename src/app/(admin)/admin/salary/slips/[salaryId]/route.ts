import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { officeSlip } from "@/modules/salary";
import { slipResponse } from "../response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Anyone's salary slip, for people with `salary.read` in its branch (ADR-0109). Every download is audited. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ salaryId: string }> },
) {
  const result = await requireApiPermission("salary.read");
  if (result instanceof Response) return result;
  const { access } = result;
  const { salaryId } = await params;
  return slipResponse(
    access,
    await officeSlip(getDb(), access, salaryId),
    false,
  );
}
