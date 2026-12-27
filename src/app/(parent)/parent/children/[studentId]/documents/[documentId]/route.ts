import { getDb } from "@/lib/db";
import { requireApiPermission } from "@/modules/identity-access/context";
import { loadPaperBrand, myChildDocumentPdf } from "@/modules/parent-portal";
import { renderDocumentPdf } from "@/modules/students/certificate-pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** A guardian downloads their own child's valid certificate or current ID card (Phase 75). Audited. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ studentId: string; documentId: string }> },
) {
  const result = await requireApiPermission("portal.parent.access");
  if (result instanceof Response) return result;
  const url = new URL(request.url);
  const { studentId, documentId } = await params;
  const data = await myChildDocumentPdf(
    getDb(),
    result.access,
    studentId,
    documentId,
    url.searchParams.get("type") ?? "",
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
