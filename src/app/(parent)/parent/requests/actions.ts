"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { raiseMyRequest, replyToMyRequest } from "@/modules/parent-portal";
import { deskFailure } from "@/modules/family-desk/action-errors";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/** A parent's own requests (Phase 46). The services work out the guardian and their children on the server. */
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const m = messages.familyDesk;

export async function raiseMyRequestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.parent.access");
  try {
    await raiseMyRequest(getDb(), access, {
      kind: text(form, "kind") as never,
      category: text(form, "category") as never,
      studentId: text(form, "studentId"),
      subject: text(form, "subject"),
      body: text(form, "body"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  revalidatePath("/parent/requests", "layout");
  return successState(m.raised);
}

export async function replyToMyRequestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.parent.access");
  try {
    await replyToMyRequest(getDb(), access, {
      requestId: text(form, "requestId"),
      body: text(form, "body"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  revalidatePath("/parent/requests", "layout");
  return successState(m.sent);
}
