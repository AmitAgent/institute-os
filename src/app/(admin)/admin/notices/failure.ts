import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import {
  NoticeAudienceUnavailableError,
  NoticeExpiryError,
  NoticeNeedsAudienceError,
  NoticeNotDraftError,
  NoticeNotFoundError,
  NoticeNotPublishedError,
} from "@/modules/communications";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

/** Turns anything a notice service throws into something safe to show; unexpected errors are logged by kind only. */
export function noticeFailureState(error: unknown, form?: FormData): FormState {
  if (error instanceof ZodError) {
    const state = failureState(error, form);
    // Audience problems have no single field: show them on the audience box.
    if (
      state.status === "error" &&
      error.issues.some((issue) => issue.path[0] === "audiences")
    ) {
      state.fieldErrors.audiences = error.issues.find(
        (issue) => issue.path[0] === "audiences",
      )!.message;
    }
    return state;
  }
  if (error instanceof AccessDeniedError) return failureState(error, form);
  const values = typedValues(form);
  const field =
    error instanceof NoticeAudienceUnavailableError ||
    error instanceof NoticeNeedsAudienceError
      ? "audiences"
      : error instanceof NoticeExpiryError
        ? "publishAt"
        : null;
  if (
    field !== null ||
    error instanceof NoticeNotDraftError ||
    error instanceof NoticeNotFoundError ||
    error instanceof NoticeNotPublishedError
  ) {
    const message = (error as Error).message;
    return {
      status: "error",
      message,
      fieldErrors: field ? { [field]: message } : {},
      values,
    };
  }
  console.error("[notices] unexpected error", safeErrorSummary(error));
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
