"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  raiseRequestForFamily,
  replyToFamilyRequest,
  resolveFamilyRequest,
  updateFamilyRequest,
} from "@/modules/family-desk";
import { deskFailure } from "@/modules/family-desk/action-errors";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/** Staff actions on family requests (Phase 46). The services re-check `complaints.manage` and the branch. */
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const m = messages.familyDesk;
const done = (message: string) => {
  revalidatePath("/admin/requests", "layout");
  return successState(message);
};

export async function raiseForFamilyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("complaints.manage");
  try {
    await raiseRequestForFamily(getDb(), access, {
      guardianId: text(form, "guardianId"),
      kind: text(form, "kind") as never,
      category: text(form, "category") as never,
      priority: text(form, "priority"),
      studentId: text(form, "studentId"),
      subject: text(form, "subject"),
      body: text(form, "body"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  return done(m.raisedStaff);
}

export async function updateRequestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("complaints.manage");
  try {
    await updateFamilyRequest(getDb(), access, {
      requestId: text(form, "requestId"),
      assignedMembershipId: text(form, "assignedMembershipId"),
      priority: text(form, "priority") as never,
      status: text(form, "status") as never,
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  return done(m.saved);
}

export async function staffReplyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("complaints.manage");
  try {
    await replyToFamilyRequest(getDb(), access, {
      requestId: text(form, "requestId"),
      body: text(form, "body"),
      internal: form.get("internal") === "on",
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  return done(m.sent);
}

export async function resolveRequestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("complaints.manage");
  try {
    await resolveFamilyRequest(getDb(), access, {
      requestId: text(form, "requestId"),
      resolution: text(form, "resolution"),
      close: form.get("close") === "on",
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  return done(m.resolved);
}
