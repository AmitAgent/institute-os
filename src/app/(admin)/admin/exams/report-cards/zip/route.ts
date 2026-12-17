import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { ExaminationNotFoundError } from "@/modules/examinations";
import {
  downloadReportCardsZip,
  parseCardParam,
  ReportCardError,
} from "@/modules/examinations/report-cards";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const notFound = () =>
  Response.json({ error: "not_found" }, { status: 404, headers: noStore });

/** Every student's latest report card of a class or batch, in one zip (Phase 41). Needs exams.report_cards; audited. */
export async function GET(request: Request) {
  const result = await requireApiPermission("exams.report_cards");
  if (result instanceof Response) return result;
  const url = new URL(request.url);
  const key = parseCardParam(url.searchParams.get("card"));
  const groupKey = url.searchParams.get("group");
  if (!key || !groupKey) return notFound();
  try {
    const file = await downloadReportCardsZip(
      getDb(),
      getStorage(),
      result.access,
      {
        key,
        groupKey,
      },
    );
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        ...noStore,
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "Content-Length": String(file.bytes.length),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (
      error instanceof ExaminationNotFoundError ||
      error instanceof ReportCardError
    )
      return notFound();
    throw error;
  }
}
