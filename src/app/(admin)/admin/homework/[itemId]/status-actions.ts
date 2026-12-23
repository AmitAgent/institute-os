"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { ContinuityError, recordWorkStatus } from "@/modules/continuity";
import { requirePermission } from "@/modules/identity-access/context";

/**
 * Records one student's homework status (Phase 69, ADR-0074). The service checks the teacher's groups, the student and
 * the item again; the result comes back in the address so the page can say what happened.
 */
export async function recordStatusAction(form: FormData): Promise<void> {
  const access = await requirePermission("homework.read");
  const value = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };
  const itemId = value("itemId");
  let outcome = "saved";
  try {
    await recordWorkStatus(getDb(), access, {
      itemId,
      enrollmentId: value("enrollmentId"),
      status: value("status") as "reviewed",
      source:
        value("source") === "teacher_observation"
          ? "teacher_observation"
          : "teacher_entered_paper",
      comment: value("comment"),
      internalNote: value("internalNote"),
      excusedReason: value("excusedReason"),
      reason: value("reason"),
    });
  } catch (error) {
    if (error instanceof ContinuityError) outcome = error.message;
    else if (error instanceof ZodError)
      outcome = error.issues[0]?.message ?? "Check the form.";
    else throw error;
  }
  redirect(
    `/admin/homework/${encodeURIComponent(itemId)}?status=${encodeURIComponent(outcome)}#who`,
  );
}
