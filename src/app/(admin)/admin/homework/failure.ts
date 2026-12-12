import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

/** The homework and file errors whose messages are written for the screen. */
const KNOWN = new Set([
  "LearningItemNotFoundError",
  "LearningGroupUnavailableError",
  "LearningSubjectUnavailableError",
  "LearningItemStateError",
  "UploadRejectedError",
]);

/** Turns anything a homework service throws into something safe to show; unexpected errors are logged by kind. */
export function homeworkFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [key, value] of form?.entries() ?? [])
    if (typeof value === "string") values[key] = value;
  if (error instanceof Error && KNOWN.has(error.name)) {
    return { status: "error", message: error.message, fieldErrors: {}, values };
  }
  console.error("[homework] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
