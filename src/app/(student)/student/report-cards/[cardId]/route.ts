import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { myReportCardLink } from "@/modules/student-portal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** A student downloads one of their own current report cards (Phase 47). Anything else is 404. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ cardId: string }> },
) {
  const result = await requireApiPermission("portal.student.access");
  if (result instanceof Response) return result;
  const { cardId } = await params;
  const link = await myReportCardLink(
    getDb(),
    getStorage(),
    result.access,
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
