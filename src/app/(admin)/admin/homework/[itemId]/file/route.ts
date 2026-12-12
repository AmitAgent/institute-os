import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { staffLearningFileLink } from "@/modules/learning";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * Staff open an item's file (Phase 23B.1, ADR-0030): the same read rules as the item page, then a redirect to a
 * five-minute signed link (audited). Anything else is 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ itemId: string }> },
) {
  const result = await requireApiPermission("homework.read");
  if (result instanceof Response) return result;
  const { itemId } = await params;
  const link = await staffLearningFileLink(
    getDb(),
    getStorage(),
    result.access,
    itemId,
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
