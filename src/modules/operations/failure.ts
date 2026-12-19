import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

/**
 * Form outcome for the feature switches and the education screens (Phases 58 to 61). Errors whose class name ends in
 * `InputError`, `StateError`, `NotFoundError`, `OffError`, `DependencyError`, `BudgetError` or `ReviewError` carry a
 * message written for the screen; anything else is logged by kind only (never the error, which may hold a teacher's
 * note) and shown as a generic message.
 */
const SHOWN =
  /(InputError|StateError|NotFoundError|OffError|DependencyError|BudgetError|ReviewError)$/;

export function screenFailureState(error: unknown, form?: FormData): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [key, value] of form?.entries() ?? [])
    if (typeof value === "string") values[key] = value;
  if (error instanceof Error && SHOWN.test(error.name))
    return { status: "error", message: error.message, fieldErrors: {}, values };
  console.error("[education] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
