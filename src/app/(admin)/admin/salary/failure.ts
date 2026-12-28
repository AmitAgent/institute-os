import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { SalaryError } from "@/modules/salary";

/**
 * Turns anything a salary service throws into something safe to show. Anything unexpected is logged as its kind and
 * PostgreSQL code only: the raw error can carry amounts.
 */
export function salaryFailureState(error: unknown, form: FormData): FormState {
  if (error instanceof ZodError)
    // An allowance's amount is items[0].amount: its field is called "items.0.amount".
    return failureState(
      new ZodError(
        error.issues.map((issue) => ({
          ...issue,
          path: [issue.path.join(".")],
        })),
      ),
      form,
    );
  if (error instanceof AccessDeniedError) return failureState(error, form);
  const known = error instanceof SalaryError;
  if (!known)
    console.error("[salary] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: known ? error.message : "Something went wrong. Please try again.",
    fieldErrors: {},
    values: Object.fromEntries(
      [...form.entries()].filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
  };
}
