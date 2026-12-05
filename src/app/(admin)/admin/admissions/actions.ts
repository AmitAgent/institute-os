"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { enquiryFailureState } from "@/modules/admissions/action-errors";
import { setEnquiryStatus } from "@/modules/admissions/staff";
import { successState, type FormState } from "@/modules/organisation";

/**
 * Staff action for admission enquiries (Phase 09). Same rules as the other admin actions: check the permission
 * first, take the institute from the server, and let the service re-check the permission and the enquiry's branch.
 */
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

export async function setEnquiryStatusAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await setEnquiryStatus(
      getDb(),
      access,
      text(form, "enquiryId") ?? "",
      text(form, "status") ?? "",
    );
  } catch (error) {
    return enquiryFailureState(error, form);
  }
  revalidatePath("/admin/admissions", "layout");
  return successState(messages.admissions.statusSaved);
}
