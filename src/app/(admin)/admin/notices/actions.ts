"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  createNoticeDraft,
  expireNotice,
  publishNotice,
  updateNoticeDraft,
} from "@/modules/communications";
import { audiencesFromForm } from "@/modules/communications/form";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { noticeFailureState } from "./failure";

/**
 * Notice actions (Phase 21A.2). The permission first, then plain text from the form to the services, which check the
 * person's branches and every audience again. The institute and the person come from the session.
 */
const m = messages.notices;

const draftFrom = (form: FormData) => ({
  title: formText(form, "title") ?? "",
  body: formText(form, "body") ?? "",
  expiresAt: formText(form, "expiresAt") ?? "",
  audiences: audiencesFromForm(form),
});

export async function createNoticeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("notices.manage");
  let id: string;
  try {
    ({ id } = await createNoticeDraft(getDb(), access, draftFrom(form)));
  } catch (error) {
    return noticeFailureState(error, form);
  }
  revalidatePath("/admin/notices", "layout");
  redirect(`/admin/notices/${id}`);
}

export async function updateNoticeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("notices.manage");
  try {
    await updateNoticeDraft(
      getDb(),
      access,
      formText(form, "noticeId") ?? "",
      draftFrom(form),
    );
  } catch (error) {
    return noticeFailureState(error, form);
  }
  revalidatePath("/admin/notices", "layout");
  return successState(m.saved);
}

export async function publishNoticeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("notices.manage");
  try {
    await publishNotice(getDb(), access, formText(form, "noticeId") ?? "", {
      publishAt: formText(form, "publishAt") ?? "",
    });
  } catch (error) {
    return noticeFailureState(error, form);
  }
  revalidatePath("/admin/notices", "layout");
  return successState(m.published);
}

export async function expireNoticeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("notices.manage");
  try {
    await expireNotice(getDb(), access, formText(form, "noticeId") ?? "");
  } catch (error) {
    return noticeFailureState(error, form);
  }
  revalidatePath("/admin/notices", "layout");
  return successState(m.expired);
}
