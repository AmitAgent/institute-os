import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
} from "@/lib/db/schema/applications";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { InvalidApplicationStepError } from "./application-errors";
import {
  documentChangeSchema,
  type DocumentChangeInput,
} from "./application-validators";
import { getApplication, lockApplication } from "./applications";

/**
 * The document CHECKLIST of an application (Phase 11, ADR-0010). Status only: no file is stored, because there is
 * no object storage yet. Every application starts with the standard list, all `pending`. Staff mark each as
 * received, verified (who and when are recorded) or waived (not needed). Which documents an institute really
 * requires is its decision; nothing here blocks approval on the checklist.
 */
export type DocumentView = {
  documentType: DocumentType;
  status: DocumentStatus;
  verifiedAt: Date | null;
};

/** The checklist in the standard order. Needs `admissions.read` and the application's branch. */
export async function listDocuments(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<DocumentView[]> {
  const application = await getApplication(db, context, applicationId);
  const d = schema.admissionDocuments;
  const rows = await db
    .select({
      documentType: d.documentType,
      status: d.status,
      verifiedAt: d.verifiedAt,
    })
    .from(d)
    .where(
      and(
        eq(d.tenantId, context.tenantId),
        eq(d.applicationId, application.id),
      ),
    );
  const byType = new Map(rows.map((row) => [row.documentType, row]));
  return DOCUMENT_TYPES.map((documentType) => {
    const row = byType.get(documentType);
    return {
      documentType,
      status: (row?.status ?? "pending") as DocumentStatus,
      verifiedAt: row?.verifiedAt ?? null,
    };
  });
}

/** Sets one document's status. Needs `admissions.manage`; not possible once the application is closed or enrolled. */
export async function setDocumentStatus(
  db: Database,
  context: AccessContext,
  applicationId: string,
  input: DocumentChangeInput,
): Promise<{ changed: boolean }> {
  assertCan(context, "admissions.manage");
  const change = documentChangeSchema.parse(input);
  return db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    if (
      !["in_progress", "pending_approval", "approved"].includes(
        application.status,
      )
    ) {
      throw new InvalidApplicationStepError(
        "The checklist cannot be changed once the application is closed or enrolled.",
      );
    }
    const d = schema.admissionDocuments;
    const [before] = await tx
      .select({ id: d.id, status: d.status })
      .from(d)
      .where(
        and(
          eq(d.tenantId, context.tenantId),
          eq(d.applicationId, application.id),
          eq(d.documentType, change.documentType),
        ),
      )
      .for("update");
    if (!before) throw new InvalidApplicationStepError();
    if (before.status === change.status) return { changed: false };
    const verified = change.status === "verified";
    await tx
      .update(d)
      .set({
        status: change.status,
        verifiedByUserId: verified ? context.userId : null,
        verifiedAt: verified ? new Date() : null,
      })
      .where(eq(d.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_document.status_changed",
      resourceType: "admission_application",
      resourceId: application.id,
      previousValues: {
        documentType: change.documentType,
        status: before.status,
      },
      newValues: { documentType: change.documentType, status: change.status },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}
