import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { myLearningFile } from "@/modules/student-portal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** A student opens the file of an item published to one of their groups (Phase 47). Anything else is 404. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ itemId: string }> },
) {
  const result = await requireApiPermission("portal.student.access");
  if (result instanceof Response) return result;
  const { itemId } = await params;
  const link = await myLearningFile(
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
