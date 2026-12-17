import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { AnnouncementError } from "@/modules/public-site/announcements";
import { FollowupError } from "./followups";
import { FamilyRequestError } from "./requests";

/** A form state for a Phase 46 action's failure. Only an unexpected error's kind is logged, never the form. */
export function deskFailure(error: unknown, form: FormData): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") values[k] = v;
  if (
    error instanceof FollowupError ||
    error instanceof FamilyRequestError ||
    error instanceof AnnouncementError
  )
    return { status: "error", message: error.message, fieldErrors: {}, values };
  console.error("[family-desk] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
