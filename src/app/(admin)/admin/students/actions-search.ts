"use server";
import { getDb } from "@/lib/db";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { requirePermission } from "@/modules/identity-access/context";
import {
  listStudentRows,
  type StudentRows,
} from "@/modules/students/student-list";

/**
 * The student search for a number, asked for with a POST so that it is in no address (Phase 111). The rules on who sees
 * and may search what are those of `listStudentRows`.
 */
export async function searchStudentsAction(
  text: string,
  page: number,
): Promise<StudentRows | null> {
  const access = await requirePermission("students.read");
  try {
    return await listStudentRows(getDb(), access, {
      search: String(text),
      page: Number(page),
    });
  } catch (error) {
    console.error("[students] search failed", safeErrorSummary(error));
    return null;
  }
}
