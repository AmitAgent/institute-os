"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { requirePermission } from "@/modules/identity-access/context";
import {
  importStudents,
  MAX_IMPORT_FILE_BYTES,
  previewImport,
  type ImportResult,
} from "@/modules/student-import";

/**
 * The two steps of a student import (Phase 104): check, then import. The browser sends the file both times, so nothing
 * is kept on the server in between. The service checks the permissions again. A file holds children's names and phone
 * numbers, so an unexpected error is logged as its kind only.
 */
export async function studentImportAction(
  form: FormData,
): Promise<ImportResult> {
  const access = await requirePermission("students.manage");
  const file = form.get("file");
  const m = messages.studentImport;
  if (!(file instanceof File) || file.size === 0)
    return { status: "refused", problem: m.chooseFile };
  if (file.size > MAX_IMPORT_FILE_BYTES)
    return { status: "refused", problem: m.fileProblems.too_big };
  const fingerprint = form.get("fingerprint");
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (typeof fingerprint !== "string")
      return await previewImport(getDb(), access, bytes);
    const result = await importStudents(getDb(), access, bytes, fingerprint);
    if (result.status === "done") revalidatePath("/admin", "layout");
    return result;
  } catch (error) {
    console.error("[student-import] unexpected error", safeErrorSummary(error));
    return { status: "refused", problem: m.failed };
  }
}
