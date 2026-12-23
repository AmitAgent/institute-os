import { getDb } from "@/lib/db";
import { getRegisterCards } from "@/modules/attendance";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * The register's student cards (Phase 68). Called by the browser after the register is on screen; the same reading
 * rule as the register. 204 when the card is switched off, 404 for a register the person may not read.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const result = await requireApiPermission("attendance.read");
  if (result instanceof Response) return result;
  const cards = await getRegisterCards(
    getDb(),
    result.access,
    (await params).sessionId,
  );
  if (cards === null)
    return new Response(null, { status: 204, headers: noStore });
  return Response.json(cards, { headers: noStore });
}
