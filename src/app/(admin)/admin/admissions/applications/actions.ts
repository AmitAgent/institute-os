"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { ApplicationAlreadyExistsError } from "@/modules/admissions/application-errors";
import {
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
import { setDocumentStatus } from "@/modules/admissions/application-documents";
import {
  activateApplication,
  approveApplication,
  rejectApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  convertEnquiry,
  createApplication,
  selectBranchProgram,
  updateApplicationDetails,
  withdrawApplication,
} from "@/modules/admissions/applications";
import { applicationFailureState } from "./failure";
import { requirePermission } from "@/modules/identity-access/context";
import {
  setEnrollmentGuardianVisibility,
  setEnrollmentStatus,
} from "@/modules/students/enrollments";
import { formText } from "@/modules/students/form-data";
import { successState, type FormState } from "@/modules/organisation";

/**
 * Staff actions for applications and enrollments (Phase 11). Every action starts with requirePermission, then the
 * service checks again (permission, branch scope, this institute's rows only, and that the application is in the
 * right status). The institute is never taken from the form, and ids from the form are only ever looked up inside
 * the institute the server resolved. Errors go through `applicationFailureState`, which never logs a name or phone.
 */
const m = messages.applications;
const refresh = () => revalidatePath("/admin", "layout");
const text = (form: FormData, key: string) => formText(form, key) ?? "";

const detailsOf = (form: FormData) => ({
  applicantName: text(form, "applicantName"),
  dateOfBirth: formText(form, "dateOfBirth"),
  guardianName: text(form, "guardianName"),
  guardianPhone: text(form, "guardianPhone"),
});

export async function createApplicationAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  let id: string;
  try {
    id = (
      await createApplication(getDb(), access, {
        ...detailsOf(form),
        branchId: formText(form, "branchId"),
      })
    ).id;
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  redirect(`/admin/admissions/applications/${id}`);
}

export async function convertEnquiryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  let id: string;
  try {
    id = (await convertEnquiry(getDb(), access, text(form, "enquiryId"))).id;
  } catch (error) {
    if (error instanceof ApplicationAlreadyExistsError) {
      redirect(`/admin/admissions/applications/${error.applicationId}`);
    }
    return applicationFailureState(error, form);
  }
  refresh();
  redirect(`/admin/admissions/applications/${id}`);
}

export async function updateDetailsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    const result = await updateApplicationDetails(
      getDb(),
      access,
      text(form, "applicationId"),
      detailsOf(form),
    );
    refresh();
    return successState(
      result.reviewReset ? m.detailsSavedReviewReset : m.detailsSaved,
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
}

export async function selectProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await selectBranchProgram(
      getDb(),
      access,
      text(form, "applicationId"),
      text(form, "branchProgramId"),
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.placeSaved);
}

export async function confirmNewAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await confirmNewStudent(getDb(), access, text(form, "applicationId"));
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.reviewSaved);
}

export async function linkExistingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await linkExistingStudent(
      getDb(),
      access,
      text(form, "applicationId"),
      text(form, "studentId"),
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.reviewSaved);
}

export async function documentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await setDocumentStatus(getDb(), access, text(form, "applicationId"), {
      documentType: text(form, "documentType") as never,
      status: text(form, "status") as never,
    });
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.documentSaved);
}

export async function submitAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    const result = await submitApplication(
      getDb(),
      access,
      text(form, "applicationId"),
    );
    refresh();
    return successState(
      result.status === "approved"
        ? m.submittedApproved
        : m.submittedForApproval,
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
}

export async function approveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.approve");
  try {
    await approveApplication(getDb(), access, text(form, "applicationId"));
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.approved);
}

export async function rejectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.approve");
  try {
    await rejectApplication(
      getDb(),
      access,
      text(form, "applicationId"),
      text(form, "reason"),
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.rejected);
}

export async function withdrawAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await withdrawApplication(
      getDb(),
      access,
      text(form, "applicationId"),
      text(form, "reason"),
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.withdrawn);
}

export async function activateAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  try {
    await activateApplication(getDb(), access, text(form, "applicationId"));
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(m.activated);
}

/** Phase 19B: show or hide an enrollment from the student's guardians in the parent portal. */
export async function setEnrollmentGuardianVisibilityAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  const visible = text(form, "visible") === "true";
  try {
    await setEnrollmentGuardianVisibility(
      getDb(),
      access,
      text(form, "enrollmentId"),
      visible,
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(
    visible
      ? messages.enrollments.shownToGuardians
      : messages.enrollments.hiddenFromGuardians,
  );
}

export async function setEnrollmentStatusAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  try {
    await setEnrollmentStatus(
      getDb(),
      access,
      text(form, "enrollmentId"),
      text(form, "status"),
      text(form, "reason"),
    );
  } catch (error) {
    return applicationFailureState(error, form);
  }
  refresh();
  return successState(messages.enrollments.statusSaved);
}
