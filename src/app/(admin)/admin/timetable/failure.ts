import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

/** The timetable errors whose messages are written for the screen (a clash message names every clash). */
const KNOWN = new Set([
  "TimetableNotFoundError",
  "TimetableTeacherUnassignedError",
  "TimetableConflictError",
  "TimetableStateError",
]);

export function timetableFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [key, value] of form?.entries() ?? [])
    if (typeof value === "string") values[key] = value;
  if (error instanceof Error && KNOWN.has(error.name))
    return { status: "error", message: error.message, fieldErrors: {}, values };
  const code = (error as { constraint?: string } | null)?.constraint;
  if (code === "timetable_slots_conflict")
    return {
      status: "error",
      message:
        "Another planner just published a slot that clashes. Reload the page to see it.",
      fieldErrors: {},
      values,
    };
  if (
    code?.startsWith("classrooms_") ||
    code?.startsWith("timetable_sessions_")
  )
    return {
      status: "error",
      message: "That name is already used in this branch.",
      fieldErrors: { name: "That name is already used in this branch." },
      values,
    };
  console.error("[timetable] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
