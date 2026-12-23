import { getDb } from "@/lib/db";
import { downloadImpactReport } from "@/modules/education/impact-pdf";
import { requireApiPermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** The impact report as a PDF (Phase 65, ADR-0070). Owner only (`impact.manage`); every export is audited. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ reportId: string }> },
) {
  const result = await requireApiPermission("impact.manage");
  if (result instanceof Response) return result;
  const pdf = await downloadImpactReport(
    getDb(),
    result.access,
    (await params).reportId,
  );
  if (!pdf)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  return new Response(new Uint8Array(pdf.bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdf.fileName}"`,
      "Content-Length": String(pdf.bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
