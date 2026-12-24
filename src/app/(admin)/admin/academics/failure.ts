import "server-only";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { EnrollmentNotFoundError } from "@/modules/students/errors";
import {
  AlreadyAssignedError,
  AssignmentEnrollmentNotActiveError,
  AssignmentEnrollmentNotFoundError,
  AssignmentMismatchError,
  AssignmentNotFoundError,
  CoachingArchivedError,
  CoachingNotFoundError,
  CourseArchivedParentError,
  CourseUnavailableError,
  DuplicateCoachingNameError,
  NotCoachingProgramError,
  SubjectAlreadyLinkedError,
  SubjectMismatchError,
} from "@/modules/academics-coaching/errors";
import { BatchFullError } from "@/modules/academics-coaching/seats";
import {
  AcademicYearOverlapError,
  AcademicsArchivedError,
  AcademicsNotFoundError,
  DuplicateNameError,
  EnrollmentNotActiveError,
  NotSchoolProgramError,
  PairUnavailableError,
  ParentArchivedError,
  PlacementMismatchError,
  PromotionTargetError,
  SameYearError,
} from "@/modules/academics-school/errors";

/**
 * Turns anything an academics service throws into something safe to show. Known problems get their own message
 * (written for the person using the screen). Anything unexpected is shown as a generic message and logged as its KIND
 * and PostgreSQL code only: a database error carries the SQL parameters, which here can include a child's record.
 * (Lives beside the actions, not in the module: the module itself never logs.)
 */
export function academicsFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError) {
    return failureState(error, form);
  }
  if (
    error instanceof AcademicsNotFoundError ||
    error instanceof AcademicsArchivedError ||
    error instanceof ParentArchivedError ||
    error instanceof PairUnavailableError ||
    error instanceof NotSchoolProgramError ||
    error instanceof AcademicYearOverlapError ||
    error instanceof EnrollmentNotFoundError ||
    error instanceof EnrollmentNotActiveError ||
    error instanceof PlacementMismatchError ||
    error instanceof PromotionTargetError ||
    error instanceof SameYearError ||
    error instanceof CoachingNotFoundError ||
    error instanceof CoachingArchivedError ||
    error instanceof CourseArchivedParentError ||
    error instanceof CourseUnavailableError ||
    error instanceof NotCoachingProgramError ||
    error instanceof SubjectAlreadyLinkedError ||
    error instanceof SubjectMismatchError ||
    error instanceof AlreadyAssignedError ||
    error instanceof AssignmentEnrollmentNotActiveError ||
    error instanceof AssignmentEnrollmentNotFoundError ||
    error instanceof AssignmentMismatchError ||
    error instanceof AssignmentNotFoundError ||
    error instanceof BatchFullError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: {},
    };
  }
  if (
    error instanceof DuplicateNameError ||
    error instanceof DuplicateCoachingNameError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: { name: error.message },
      values: {},
    };
  }
  console.error("[academics] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values: {},
  };
}
