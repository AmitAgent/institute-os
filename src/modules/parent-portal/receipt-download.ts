import type { Database } from "@/lib/db";
import {
  receiptFileAfterAccessCheck,
  type ReceiptInstitute,
} from "@/modules/finance/receipt-pdf";
import { loadReceiptAfterAccessCheck } from "@/modules/finance/receipts";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listMyChildReceipts } from "./children";

/**
 * A guardian downloads one of their child's receipts (Phase 19B, ADR-0026). Server-only (it builds a PDF): imported
 * directly by the parent receipt route, never re-exported from the module index.
 *
 * The check IS the access layer's list: the payment must be one of `listMyChildReceipts` for a child this guardian
 * may see with fees, on an enrollment visible to guardians. Anything else, including another family's payment,
 * returns null. Every download is audited (actor: the guardian's account) before the bytes are returned.
 */
export async function downloadMyChildReceipt(
  db: Database,
  context: AccessContext,
  studentId: string,
  paymentId: string,
  institute: ReceiptInstitute,
  now: Date = new Date(),
): Promise<{ fileName: string; bytes: Buffer } | null> {
  const receipts = await listMyChildReceipts(db, context, studentId);
  const allowed = receipts?.find((r) => r.paymentId === paymentId);
  if (!allowed) return null;
  const receipt = await loadReceiptAfterAccessCheck(
    db,
    context.tenantId,
    allowed.paymentId,
  );
  if (!receipt) return null;
  return receiptFileAfterAccessCheck(db, context, receipt, institute, now, {
    portal: "parent",
    studentId,
  });
}
