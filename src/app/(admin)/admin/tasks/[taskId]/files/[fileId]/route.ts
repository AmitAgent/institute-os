import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { taskFileLink } from "@/modules/tasks-approvals/tasks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * Opens a task's file (Phase 27A.1): anyone who may see the task (assignee, creator, manager in its branch), then a
 * redirect to a five-minute signed link (audited). Anything else is 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ taskId: string; fileId: string }> },
) {
  const result = await requireApiPermission("portal.admin.access");
  if (result instanceof Response) return result;
  const { taskId, fileId } = await params;
  const link = await taskFileLink(
    getDb(),
    getStorage(),
    result.access,
    taskId,
    fileId,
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
