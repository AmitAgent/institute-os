import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { myLearningFileLink } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * A parent opens the file of a homework or resource item (Phase 23B.2, ADR-0030). Needs `portal.parent.access`; the
 * access layer decides whether the item is published for one of their children through a homework link, then
 * redirects to a five-minute signed link (audited). Anything else is 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ itemId: string }> },
) {
  const result = await requireApiPermission("portal.parent.access");
  if (result instanceof Response) return result;
  const { itemId } = await params;
  const link = await myLearningFileLink(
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
