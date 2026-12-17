import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { myChildReportCardLink } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * A parent downloads their child's report card (Phase 41, ADR-0049). Needs `portal.parent.access`; the access layer
 * decides whether the card belongs to a child they may see with results, then redirects to a five-minute signed link
 * (audited). Anything else is 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ studentId: string; cardId: string }> },
) {
  const result = await requireApiPermission("portal.parent.access");
  if (result instanceof Response) return result;
  const { studentId, cardId } = await params;
  const link = await myChildReportCardLink(
    getDb(),
    getStorage(),
    result.access,
    studentId,
    cardId,
  );
  if (!link)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  return new Response(null, {
    status: 303,
    headers: { ...noStore, Location: link },
  });
}
