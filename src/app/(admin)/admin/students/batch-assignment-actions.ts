"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  assignEnrollmentToBatch,
  endBatchAssignment,
  moveEnrollmentBetweenBatches,
} from "@/modules/academics-coaching";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { academicsFailureState } from "../academics/failure";

/**
 * Batch assignment actions (Phase 13B.3). Thin on purpose: they read plain text from the form and hand it to the
 * services, which check the permission and the person's branch again, take the course, branch and program from the
 * chosen batch, and refuse a full batch under the batch lock. The institute and the person always come from the
 * session, never from the form.
 */
const m = messages.coaching;
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

export async function assignBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  let change;
  try {
    ({ change } = await assignEnrollmentToBatch(getDb(), access, {
      enrollmentId: text(form, "enrollmentId") ?? "",
      batchId: text(form, "batchId") ?? "",
      reason: text(form, "reason"),
    }));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(change === "assigned" ? m.batchAssigned : m.batchAlready);
}

export async function moveBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  let change;
  try {
    ({ change } = await moveEnrollmentBetweenBatches(getDb(), access, {
      enrollmentId: text(form, "enrollmentId") ?? "",
      fromBatchId: text(form, "fromBatchId") ?? "",
      toBatchId: text(form, "toBatchId") ?? "",
      reason: text(form, "reason"),
    }));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(change === "moved" ? m.batchMoved : m.batchAlready);
}

export async function endBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  let change;
  try {
    ({ change } = await endBatchAssignment(getDb(), access, {
      enrollmentId: text(form, "enrollmentId") ?? "",
      batchId: text(form, "batchId") ?? "",
      reason: text(form, "reason") ?? "",
    }));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(change === "ended" ? m.batchEnded : m.batchEndedNothing);
}
