import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import {
  canImportStudents,
  listImportGroups,
  templateCsv,
  templateXlsx,
} from "@/modules/student-import";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** The empty student list to fill in (Phase 104), as Excel with the names of the classes, or as CSV. */
export async function GET(request: Request) {
  const result = await requireApiPermission("students.manage");
  if (result instanceof Response) return result;
  if (!canImportStudents(result.access))
    return Response.json(
      { error: "forbidden" },
      { status: 403, headers: noStore },
    );
  const csv = new URL(request.url).searchParams.get("format") === "csv";
  const body = csv
    ? templateCsv()
    : new Uint8Array(
        templateXlsx((await listImportGroups(getDb(), result.access)).labels),
      );
  return new Response(body, {
    headers: {
      ...noStore,
      "Content-Type": csv
        ? "text/csv; charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="student-list.${csv ? "csv" : "xlsx"}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
