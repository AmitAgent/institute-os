"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getAuth } from "@/modules/identity-access/auth";
import { requirePermission } from "@/modules/identity-access/context";
import { createPortalAccounts } from "@/modules/identity-access/users";
import { successState, type FormState } from "@/modules/organisation";
import { studentFailureState } from "@/modules/students/action-errors";
import { formText } from "@/modules/students/form-data";
import { PortalAccountUnavailableError } from "@/modules/students/portal-access";
import {
  StudentAlreadyHasPortalError,
  StudentNotEnrolledError,
  createStudentPortalAccess,
  revokeStudentPortalAccess,
} from "@/modules/students/student-portal-access";

/** Student-portal login actions (Phase 47). The service re-checks `students.portal` and every branch. */
const m = messages.studentPortal;

function failure(error: unknown, form: FormData): FormState {
  if (
    error instanceof StudentNotEnrolledError ||
    error instanceof StudentAlreadyHasPortalError ||
    error instanceof PortalAccountUnavailableError
  )
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: { email: formText(form, "email") ?? "" },
    };
  return studentFailureState(error, form);
}

export async function createStudentPortalAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("students.portal");
  const email = (formText(form, "email") ?? "").trim().toLowerCase();
  try {
    await createStudentPortalAccess(
      getDb(),
      access,
      createPortalAccounts(getAuth()),
      formText(form, "studentId") ?? "",
      { email },
    );
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath("/admin/students", "layout");
  return successState(m.adminCreated.replace("{email}", email));
}

export async function revokeStudentPortalAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("students.portal");
  try {
    await revokeStudentPortalAccess(
      getDb(),
      access,
      formText(form, "studentId") ?? "",
    );
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath("/admin/students", "layout");
  return successState(m.adminRevoked);
}
