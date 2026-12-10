import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import {
  AssignmentAlreadyEndedError,
  AssignmentOverlapError,
  ClassTeacherTakenError,
  InvalidEndDateError,
  NoStaffAssignmentError,
  StaffAssignmentNotFoundError,
  StaffUnavailableError,
  TeachingGroupUnavailableError,
  TeachingSubjectMismatchError,
  MembershipAlreadyLinkedError,
  MembershipUnavailableError,
  StaffAlreadyLinkedError,
  StaffArchivedError,
  StaffBranchUnavailableError,
  StaffNotFoundError,
} from "@/modules/staff/errors";

/**
 * Turns anything a staff service throws into something safe to show. Known problems get their own message. Anything
 * unexpected is shown as a generic message and logged as its kind and PostgreSQL code only, never the raw error (it
 * can carry a person's details in the SQL parameters).
 */
export function staffFailureState(error: unknown, form?: FormData): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError) {
    return failureState(error, form);
  }
  const typed = typedValues(form);
  if (error instanceof StaffBranchUnavailableError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { homeBranchId: error.message },
      values: typed,
    };
  }
  if (
    error instanceof MembershipUnavailableError ||
    error instanceof MembershipAlreadyLinkedError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { membershipId: error.message },
      values: {},
    };
  }
  if (error instanceof TeachingSubjectMismatchError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { subjectId: error.message },
      values: typed,
    };
  }
  if (error instanceof InvalidEndDateError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { endsOn: error.message },
      values: typed,
    };
  }
  if (
    error instanceof StaffUnavailableError ||
    error instanceof TeachingGroupUnavailableError ||
    error instanceof NoStaffAssignmentError ||
    error instanceof AssignmentOverlapError ||
    error instanceof ClassTeacherTakenError ||
    error instanceof StaffAssignmentNotFoundError ||
    error instanceof AssignmentAlreadyEndedError ||
    error instanceof StaffNotFoundError ||
    error instanceof StaffArchivedError ||
    error instanceof StaffAlreadyLinkedError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: typed,
    };
  }
  console.error("[staff] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values: typed,
  };
}

/** What the person typed, so the form keeps it. Staff forms hold no secrets. */
function typedValues(form?: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  if (!form) return values;
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}
