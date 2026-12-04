import "server-only";
import { ZodError } from "zod";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  DuplicateCodeError,
  OrganisationArchivedError,
  OrganisationNotFoundError,
} from "./errors";
import type { FormState } from "./form-state";

/**
 * Turns anything an organisation service throws into something safe to show. Known problems get their own
 * message; anything unexpected is logged on the server and shown as a generic message, never the raw error.
 */
export function failureState(error: unknown, form?: FormData): FormState {
  const values = submittedValues(form);
  if (error instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of error.issues) {
      const field = String(issue.path[0] ?? "");
      if (field && !(field in fieldErrors)) fieldErrors[field] = issue.message;
    }
    return {
      status: "error",
      message: "Please check the highlighted fields.",
      fieldErrors,
      values,
    };
  }
  if (error instanceof DuplicateCodeError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { code: error.message },
      values,
    };
  }
  if (
    error instanceof OrganisationNotFoundError ||
    error instanceof OrganisationArchivedError ||
    error instanceof AccessDeniedError
  ) {
    return { status: "error", message: error.message, fieldErrors: {}, values };
  }
  console.error("[organisation] unexpected error", error);
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}

/** The text fields of a submitted form. These forms hold no secrets, so they are safe to send back. */
function submittedValues(form?: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  if (!form) return values;
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}
