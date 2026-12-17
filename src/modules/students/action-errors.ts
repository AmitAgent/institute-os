import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  DuplicateGuardianError,
  DuplicateLinkError,
  GuardianNotFoundError,
  LastGuardianError,
  LinkNotFoundError,
  StudentNotFoundError,
} from "./errors";

/**
 * Turns anything a student or guardian service throws into something safe to show. Known problems get their own
 * message. Anything unexpected is shown as a generic message and logged as its KIND and PostgreSQL code only:
 * the database layer's errors carry the SQL parameters, which here are a child's name, a guardian's name and a
 * phone number, so the error object itself must never be logged.
 */
export function studentFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError) {
    return failureState(error, form);
  }
  if (
    error instanceof StudentNotFoundError ||
    error instanceof GuardianNotFoundError ||
    error instanceof LinkNotFoundError ||
    error instanceof DuplicateLinkError ||
    error instanceof DuplicateGuardianError ||
    error instanceof LastGuardianError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: {},
    };
  }
  console.error("[students] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values: {},
  };
}
