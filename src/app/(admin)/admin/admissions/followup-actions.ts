"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { logEnquiryActivity, setEnquiryFollowup } from "@/modules/family-desk";
import { deskFailure } from "@/modules/family-desk/action-errors";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/** Enquiry follow-up actions (Phase 46). The services re-check `admissions.manage` and the enquiry's branch. */
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const m = messages.familyDesk;

export async function setFollowupAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await setEnquiryFollowup(getDb(), access, {
      enquiryId: text(form, "enquiryId"),
      assignedMembershipId: text(form, "assignedMembershipId"),
      dueOn: text(form, "dueOn"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  revalidatePath("/admin/admissions", "layout");
  return successState(m.saved);
}

export async function logActivityAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("admissions.manage");
  try {
    await logEnquiryActivity(getDb(), access, {
      enquiryId: text(form, "enquiryId"),
      kind: text(form, "kind") as never,
      outcome: text(form, "outcome") as never,
      note: text(form, "note"),
      nextFollowUpOn: text(form, "nextFollowUpOn"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  revalidatePath("/admin/admissions", "layout");
  return successState(m.logged);
}
