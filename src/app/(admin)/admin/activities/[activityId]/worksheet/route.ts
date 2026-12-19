import { getDb } from "@/lib/db";
import { downloadWorksheet } from "@/modules/education/activity-pdf";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * The printable worksheet of an activity (Phase 61, ADR-0066): `?answers=1` adds the answer key (teacher copy).
 * Needs `portal.admin.access` and the activity's branch (the service checks); built on demand, audited.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ activityId: string }> },
) {
  const result = await requireApiPermission("portal.admin.access");
  if (result instanceof Response) return result;
  const answers = new URL(request.url).searchParams.get("answers") === "1";
  const sheet = await downloadWorksheet(
    getDb(),
    result.access,
    (await params).activityId,
    answers,
  );
  if (!sheet)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  return new Response(new Uint8Array(sheet.bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${sheet.fileName}"`,
      "Content-Length": String(sheet.bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
