import type { Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  familyDocumentPdfData,
  familyDocuments,
  type CertificatePdfData,
  type IdCardPdfData,
} from "@/modules/students/certificates";
import { getMyChild } from "./children";

/**
 * A guardian's view of their own child's certificates and ID card (Phase 75, ADR-0080): only valid ones, only for a
 * child of a verified, active link. Downloads are audited.
 */
export async function myChildDocuments(
  db: Database,
  context: AccessContext,
  studentId: string,
) {
  const child = await getMyChild(db, context, studentId);
  if (!child) return null;
  const docs = await familyDocuments(db, context.tenantId, child.studentId);
  return docs ? { child: child.fullName, ...docs } : null;
}

export async function myChildDocumentPdf(
  db: Database,
  context: AccessContext,
  studentId: string,
  documentId: string,
  type: string,
): Promise<CertificatePdfData | IdCardPdfData | null> {
  if (type !== "certificate" && type !== "id_card") return null;
  const child = await getMyChild(db, context, studentId);
  if (!child) return null;
  const data = await familyDocumentPdfData(
    db,
    context.tenantId,
    child.studentId,
    documentId,
    type,
  );
  if (data)
    await writeAuditLog(db, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: `${type}.downloaded_by_guardian`,
      resourceType: type === "certificate" ? "certificate" : "student_id_card",
      resourceId: documentId,
      newValues: {},
      requestId: context.requestId ?? null,
    });
  return data;
}
