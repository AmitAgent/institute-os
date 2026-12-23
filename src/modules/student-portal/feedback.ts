import type { Database } from "@/lib/db";
import {
  feedbackFormFor,
  openFormsFor,
  submitFeedback,
  type FeedbackFormView,
} from "@/modules/education/impact";
import type { AccessContext } from "@/modules/identity-access/policy";

/**
 * Impact pilot feedback for the signed-in student (Phase 65, ADR-0070): only forms of an evaluation that covers one of
 * their current classes or batches. Anonymous: the answer is kept without who gave it.
 */
export function myOpenFeedbackForms(
  db: Database,
  context: AccessContext,
): Promise<FeedbackFormView[]> {
  return openFormsFor(db, context, "student");
}

export function myFeedbackForm(
  db: Database,
  context: AccessContext,
  formId: string,
): Promise<FeedbackFormView | null> {
  return feedbackFormFor(db, context, formId, "student");
}

/** Saves the student's anonymous answer; the write happens in education/impact. */
export function submitMyFeedback(
  db: Database,
  context: AccessContext,
  formId: string,
  answers: number[],
): Promise<void> {
  return submitFeedback(db, context, formId, "student", { answers });
}
