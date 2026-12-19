import { getDb } from "@/lib/db";
import { activityText, getActivity } from "@/modules/education/activities";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * The text-only, low-bandwidth rendering of an activity (Phase 61): plain UTF-8 text a teacher can forward or print
 * anywhere. Without `?answers=1` it is the student copy (no answers, feedback or sources).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ activityId: string }> },
) {
  const result = await requireApiPermission("portal.admin.access");
  if (result instanceof Response) return result;
  const view = await getActivity(
    getDb(),
    result.access,
    (await params).activityId,
  );
  if (!view)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  const answers = new URL(request.url).searchParams.get("answers") === "1";
  const body = `${view.title}\n${view.subjectName} · ${view.conceptTitle}\n\n${activityText(view.type, view.content, { answers })}\n`;
  return new Response(body, {
    headers: {
      ...noStore,
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
