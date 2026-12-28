"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { successState, type FormState } from "@/modules/organisation";
import { formText } from "@/modules/students/form-data";
import {
  archiveStaff,
  createStaff,
  linkStaffAccount,
  restoreStaff,
  unlinkStaffAccount,
  updateStaff,
  type StaffInput,
} from "@/modules/staff";
import { staffFailureState } from "./failure";

/**
 * Staff record actions (Phase 14A). Thin on purpose: `staff.manage` first, the institute and branch scope come from the
 * server, and the service checks everything again. The form never supplies an institute, a user or a permission.
 */
const m = messages.staff;

function staffFromForm(form: FormData): StaffInput {
  return {
    fullName: formText(form, "fullName") ?? "",
    homeBranchId: formText(form, "homeBranchId") ?? "",
    employmentStatus: (formText(form, "employmentStatus") ??
      "") as StaffInput["employmentStatus"],
    subjectExpertise: formText(form, "subjectExpertise") ?? "",
    joinedOn: formText(form, "joinedOn") ?? "",
    leftOn: formText(form, "leftOn") ?? "",
    staffType: (formText(form, "staffType") ?? "") as StaffInput["staffType"],
    staffTypeOther: formText(form, "staffTypeOther") ?? "",
    emergencyContactName: formText(form, "emergencyContactName") ?? "",
    emergencyContactRelation: formText(form, "emergencyContactRelation") ?? "",
    emergencyContactPhone: formText(form, "emergencyContactPhone") ?? "",
  };
}

export async function createStaffAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  let id: string;
  try {
    ({ id } = await createStaff(getDb(), access, staffFromForm(form)));
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin/staff");
  redirect(`/admin/staff/${id}`);
}

export async function updateStaffAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  const staffId = formText(form, "staffId") ?? "";
  try {
    await updateStaff(getDb(), access, staffId, staffFromForm(form));
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin/staff", "layout");
  return successState(m.saved);
}

export async function archiveStaffAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await archiveStaff(getDb(), access, formText(form, "staffId") ?? "");
  } catch (error) {
    return staffFailureState(error);
  }
  revalidatePath("/admin/staff", "layout");
  return successState(m.archived);
}

export async function restoreStaffAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await restoreStaff(getDb(), access, formText(form, "staffId") ?? "");
  } catch (error) {
    return staffFailureState(error);
  }
  revalidatePath("/admin/staff", "layout");
  return successState(m.restored);
}

export async function linkStaffAccountAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await linkStaffAccount(
      getDb(),
      access,
      formText(form, "staffId") ?? "",
      formText(form, "membershipId") ?? "",
    );
  } catch (error) {
    return staffFailureState(error);
  }
  revalidatePath("/admin/staff", "layout");
  return successState(m.linked);
}

export async function unlinkStaffAccountAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await unlinkStaffAccount(getDb(), access, formText(form, "staffId") ?? "");
  } catch (error) {
    return staffFailureState(error);
  }
  revalidatePath("/admin/staff", "layout");
  return successState(m.unlinked);
}
