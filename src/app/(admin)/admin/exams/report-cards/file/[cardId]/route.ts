import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { reportCardLink } from "@/modules/examinations/report-cards";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** A stored report card: a five-minute signed link after the permission check (Phase 41). Audited. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ cardId: string }> },
) {
  const result = await requireApiPermission("exams.read");
  if (result instanceof Response) return result;
  const { cardId } = await params;
  const link = await reportCardLink(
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
