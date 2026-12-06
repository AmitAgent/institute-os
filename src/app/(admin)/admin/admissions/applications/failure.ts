import "server-only";
import { ZodError } from "zod";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import {
  EnrollmentNotFoundError,
  InvalidEnrollmentChangeError,
  StudentNotFoundError,
} from "@/modules/students/errors";
import {
  ApplicationAlreadyExistsError,
  ApplicationIncompleteError,
  ApplicationNotFoundError,
  BranchProgramUnavailableError,
  EnquiryNotConvertibleError,
  InvalidApplicationStepError,
} from "@/modules/admissions/application-errors";
import { EnquiryNotFoundError } from "@/modules/admissions/errors";
import { safeErrorSummary } from "@/modules/admissions/safe-log";

/**
 * (Lives beside the actions, not in the admissions module: that module must never log, see tests/unit/admissions.)
 * Turns anything an application or enrollment service throws into something safe to show. Known problems get their
 * own message. Anything unexpected is shown as a generic message and logged as its KIND and PostgreSQL code only:
 * the database layer's errors carry the SQL parameters, which here are a child's name and a phone number.
 */
export function applicationFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError) {
    return failureState(error, form);
  }
  if (
    error instanceof ApplicationNotFoundError ||
    error instanceof ApplicationAlreadyExistsError ||
    error instanceof ApplicationIncompleteError ||
    error instanceof BranchProgramUnavailableError ||
    error instanceof EnquiryNotConvertibleError ||
    error instanceof EnquiryNotFoundError ||
    error instanceof InvalidApplicationStepError ||
    error instanceof StudentNotFoundError ||
    error instanceof EnrollmentNotFoundError ||
    error instanceof InvalidEnrollmentChangeError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: {},
    };
  }
  console.error("[admissions] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values: {},
  };
}
