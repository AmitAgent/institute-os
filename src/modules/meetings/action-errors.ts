import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { MeetingError } from "./shared";

/** A form state for a Phase 51 action's failure. Only an unexpected error's kind is logged, never the form. */
export function meetingFailure(error: unknown, form: FormData): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") values[k] = v;
  if (error instanceof MeetingError)
    return { status: "error", message: error.message, fieldErrors: {}, values };
  console.error("[meetings] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
