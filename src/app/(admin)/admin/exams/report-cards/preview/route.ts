import { getDb } from "@/lib/db";
import { ExaminationNotFoundError } from "@/modules/examinations";
import {
  cardInstitute,
  parseCardParam,
  previewReportCardPdf,
  ReportCardError,
} from "@/modules/examinations/report-cards";
import { requireApiPermission } from "@/modules/identity-access/context";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const notFound = () =>
  Response.json({ error: "not_found" }, { status: 404, headers: noStore });

/** One student's card as it would be generated now, shown in the browser and not stored (Phase 41). */
export async function GET(request: Request) {
  const result = await requireApiPermission("exams.report_cards");
  if (result instanceof Response) return result;
  const tenant = await getCurrentTenantResult();
  if (!tenant.ok) return notFound();
  const url = new URL(request.url);
  const key = parseCardParam(url.searchParams.get("card"));
  const groupKey = url.searchParams.get("group");
  const enrollmentId = url.searchParams.get("enrollment");
  if (!key || !groupKey || !enrollmentId) return notFound();
  try {
    const file = await previewReportCardPdf(
      getDb(),
      result.access,
      { key, groupKey, enrollmentId },
      cardInstitute(tenant.config),
    );
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        ...noStore,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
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
