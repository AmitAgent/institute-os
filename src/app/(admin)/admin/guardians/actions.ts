"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { studentFailureState } from "@/modules/students/action-errors";
import { formText, linkDetailsFromForm } from "@/modules/students/form-data";
import { createGuardian, updateGuardian } from "@/modules/students/guardians";
import { getAuth } from "@/modules/identity-access/auth";
import { createPortalAccounts } from "@/modules/identity-access/users";
import {
  GuardianAlreadyHasPortalError,
  GuardianNotVerifiedError,
  PortalAccountUnavailableError,
  createGuardianPortalAccess,
  revokeGuardianPortalAccess,
} from "@/modules/students/portal-access";
import { successState, type FormState } from "@/modules/organisation";

/**
 * Staff actions for guardians (Phase 10). Same rules as the student actions: permission first, institute from
 * the server, the service checks again. Creating a guardian from a student's page also links them to that
 * student, unverified; verifying is a separate step with its own permission.
 */
export async function createGuardianAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.manage");
  const studentId = formText(form, "studentId");
  let destination: string;
  try {
    const created = await createGuardian(
      getDb(),
      access,
      {
        fullName: formText(form, "fullName") ?? "",
        phone: formText(form, "phone") ?? "",
        email: formText(form, "email"),
      },
      studentId ? { studentId, details: linkDetailsFromForm(form) } : undefined,
    );
    destination = studentId
      ? `/admin/students/${studentId}`
      : `/admin/guardians/${created.id}`;
  } catch (error) {
    return studentFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  redirect(destination);
}

export async function updateGuardianAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.manage");
  try {
    await updateGuardian(getDb(), access, formText(form, "guardianId") ?? "", {
      fullName: formText(form, "fullName") ?? "",
      phone: formText(form, "phone") ?? "",
      email: formText(form, "email"),
    });
  } catch (error) {
    return studentFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.students.guardianSaved);
}

function portalFailure(error: unknown, form: FormData): FormState {
  if (
    error instanceof GuardianNotVerifiedError ||
    error instanceof GuardianAlreadyHasPortalError ||
    error instanceof PortalAccountUnavailableError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: { email: formText(form, "email") ?? "" },
    };
  }
  return studentFailureState(error, form);
}

/** Phase 19A.1: give a verified guardian a parent-portal login and email them the setup link. */
export async function createPortalAccessAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.portal");
  const email = (formText(form, "email") ?? "").trim().toLowerCase();
  try {
    await createGuardianPortalAccess(
      getDb(),
      access,
      createPortalAccounts(getAuth()),
      formText(form, "guardianId") ?? "",
      { email },
    );
  } catch (error) {
    return portalFailure(error, form);
  }
  revalidatePath("/admin/guardians", "layout");
  return successState(
    messages.students.portalCreated.replace("{email}", email),
  );
}

export async function revokePortalAccessAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.portal");
  try {
    await revokeGuardianPortalAccess(
      getDb(),
      access,
      formText(form, "guardianId") ?? "",
    );
  } catch (error) {
    return portalFailure(error, form);
  }
  revalidatePath("/admin/guardians", "layout");
  return successState(messages.students.portalRevoked);
}
