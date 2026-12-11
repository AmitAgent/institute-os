import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import {
  DuplicateFeeHeadError,
  DuplicateFeeStructureError,
  FeeAccountInactiveError,
  FeePairUnavailableError,
  FeePeriodInvalidError,
  FeeStructureConflictError,
  FeeTargetMismatchError,
  FinanceArchivedError,
  FinanceNotFoundError,
} from "@/modules/finance/errors";

/**
 * Turns anything a finance service throws into something safe to show. Known problems get their own message. Anything
 * unexpected is shown as a generic message and logged as its kind and PostgreSQL code only: the raw error can carry
 * amounts and other values from the SQL parameters, and financial data stays out of logs.
 */
export function feesFailureState(error: unknown, form?: FormData): FormState {
  const values = typedValues(form);
  if (error instanceof ZodError) {
    const state = failureState(error, form);
    return state;
  }
  if (error instanceof AccessDeniedError) return failureState(error, form);
  const field =
    error instanceof DuplicateFeeHeadError
      ? "name"
      : error instanceof FeeTargetMismatchError
        ? error.field
        : error instanceof FeePairUnavailableError
          ? "branchProgramId"
          : error instanceof FeePeriodInvalidError
            ? "period"
            : null;
  if (
    error instanceof DuplicateFeeHeadError ||
    error instanceof DuplicateFeeStructureError ||
    error instanceof FeePairUnavailableError ||
    error instanceof FeeTargetMismatchError ||
    error instanceof FinanceArchivedError ||
    error instanceof FinanceNotFoundError ||
    error instanceof FeeAccountInactiveError ||
    error instanceof FeePeriodInvalidError ||
    error instanceof FeeStructureConflictError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: field ? { [field]: error.message } : {},
      values,
    };
  }
  console.error("[fees] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}

function typedValues(form?: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  if (!form) return values;
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}
