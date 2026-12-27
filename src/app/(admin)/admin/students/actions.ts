"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { studentFailureState } from "@/modules/students/action-errors";
import { formText, linkDetailsFromForm } from "@/modules/students/form-data";
import {
  linkGuardian,
  revokeLink,
  updateLinkDetails,
  verifyLink,
} from "@/modules/students/links";
import { createStudent, updateStudent } from "@/modules/students/students";
import { successState, type FormState } from "@/modules/organisation";

/**
 * Staff actions for students and their guardian links (Phase 10). Every action starts with requirePermission,
 * then the service checks again (permission, all-branch scope, this institute's rows only). The institute is
 * never taken from the form, and ids from the form are only ever looked up inside the institute the server resolved.
 * Errors go through `studentFailureState`, which never logs a name or a phone number.
 */
const refresh = () => revalidatePath("/admin", "layout");

export async function createStudentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("students.manage");
  let createdId: string;
  try {
    createdId = (
      await createStudent(getDb(), access, {
        fullName: formText(form, "fullName") ?? "",
        dateOfBirth: formText(form, "dateOfBirth"),
        gender: formText(form, "gender") as "",
      })
    ).id;
  } catch (error) {
    return studentFailureState(error, form);
  }
  refresh();
  redirect(`/admin/students/${createdId}`);
}

export async function updateStudentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("students.manage");
  try {
    await updateStudent(getDb(), access, formText(form, "studentId") ?? "", {
      fullName: formText(form, "fullName") ?? "",
      dateOfBirth: formText(form, "dateOfBirth"),
      gender: formText(form, "gender") as "",
    });
  } catch (error) {
    return studentFailureState(error, form);
  }
  refresh();
  return successState(messages.students.studentSaved);
}

export async function linkGuardianAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.manage");
  try {
    await linkGuardian(getDb(), access, {
      studentId: formText(form, "studentId") ?? "",
      guardianId: formText(form, "guardianId") ?? "",
      details: linkDetailsFromForm(form),
    });
  } catch (error) {
    return studentFailureState(error, form);
  }
  refresh();
  return successState(messages.students.linkSaved);
}

export async function updateLinkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.manage");
  try {
    const result = await updateLinkDetails(
      getDb(),
      access,
      formText(form, "linkId") ?? "",
      linkDetailsFromForm(form),
    );
    refresh();
    return successState(
      result.verificationReset
        ? messages.students.linkUpdatedAndReset
        : messages.students.linkUpdated,
    );
  } catch (error) {
    return studentFailureState(error, form);
  }
}

export async function verifyLinkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.verify");
  try {
    await verifyLink(
      getDb(),
      access,
      formText(form, "linkId") ?? "",
      formText(form, "method") ?? "",
    );
  } catch (error) {
    return studentFailureState(error, form);
  }
  refresh();
  return successState(messages.students.linkVerified);
}

export async function revokeLinkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("guardians.verify");
  try {
    await revokeLink(
      getDb(),
      access,
      formText(form, "linkId") ?? "",
      formText(form, "reason") ?? "",
    );
  } catch (error) {
    return studentFailureState(error, form);
  }
  refresh();
  return successState(messages.students.linkRevoked);
}
