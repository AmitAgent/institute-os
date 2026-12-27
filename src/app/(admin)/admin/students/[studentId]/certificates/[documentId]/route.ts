import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { loadPaperBrand } from "@/modules/tenancy/paper-brand";
import { renderDocumentPdf } from "@/modules/students/certificate-pdf";
import { staffDocumentPdfData } from "@/modules/students/certificates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** A certificate (`?type=certificate`) or ID card (`?type=id_card`) as a PDF (Phase 75). Audited. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ studentId: string; documentId: string }> },
) {
  const result = await requireApiPermission("certificates.manage");
  if (result instanceof Response) return result;
  const url = new URL(request.url);
  const type =
    url.searchParams.get("type") === "id_card" ? "id_card" : "certificate";
  const { documentId } = await params;
  const data = await staffDocumentPdfData(
    getDb(),
    result.access,
    documentId,
    type,
  );
  if (!data)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  const bytes = await renderDocumentPdf(
    data,
    `${url.origin}/verify`,
    await loadPaperBrand(getDb(), result.access.tenantId),
  );
  const name = data.kind === "certificate" ? data.serial : data.cardNumber;
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}.pdf"`,
      "Content-Length": String(bytes.length),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
