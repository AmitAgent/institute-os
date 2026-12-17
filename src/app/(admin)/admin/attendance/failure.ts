import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import {
  AbsenceAlertsRefusedError,
  AttendanceFutureDateError,
  AttendanceGroupUnavailableError,
  AttendanceIncompleteError,
  AttendanceNoChangeError,
  AttendanceNotOnRosterError,
  AttendanceRecordNotFoundError,
  AttendanceSessionNotFoundError,
  AttendanceSessionNotSubmittedError,
  AttendanceSessionSubmittedError,
} from "@/modules/attendance";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

const KNOWN = [
  AbsenceAlertsRefusedError,
  AttendanceGroupUnavailableError,
  AttendanceSessionNotFoundError,
  AttendanceSessionSubmittedError,
  AttendanceSessionNotSubmittedError,
  AttendanceNotOnRosterError,
  AttendanceIncompleteError,
  AttendanceRecordNotFoundError,
  AttendanceNoChangeError,
];

/**
 * Turns anything an attendance service throws into something safe to show. Unexpected errors are logged as their
 * kind and PostgreSQL code only, never the raw error (its parameters can carry a child's details).
 */
export function attendanceFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError) {
    return failureState(error, form);
  }
  const values = typedValues(form);
  if (error instanceof AttendanceFutureDateError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { date: error.message },
      values,
    };
  }
  if (KNOWN.some((kind) => error instanceof kind)) {
    return {
      status: "error",
      message: (error as Error).message,
      fieldErrors: {},
      values,
    };
  }
  console.error("[attendance] unexpected error", safeErrorSummary(error));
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
