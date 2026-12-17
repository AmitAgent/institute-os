"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  approveDraft,
  discardDraft,
  markChatMessageHandled,
  pollChatNow,
  replyToChatMessage,
  setChatMode,
  startChatSession,
  stopChatSession,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "../../../action-state";

/** Live chat assistant actions (Phase 35). Every one is owner-only and re-checked in the service. */
const c = messages.carryon.chat;
const INBOX = "/admin/carryon/content/[projectId]/chat/[sessionId]";
const refresh = () => revalidatePath(INBOX, "page");

export async function startChatAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const projectId = formText(form, "projectId") ?? "";
  const maxDrafts = Number(formText(form, "maxDrafts") ?? "40");
  let id: string;
  try {
    ({ id } = await startChatSession(
      getDb(),
      access,
      formText(form, "broadcastId") ?? "",
      {
        mode: formText(form, "mode") ?? "",
        lessonContext: formText(form, "lessonContext") ?? "",
        maxDrafts: Number.isFinite(maxDrafts) ? maxDrafts : 0,
      },
    ));
  } catch (error) {
    return carryonFailure(error, form);
  }
  redirect(
    `/admin/carryon/content/${encodeURIComponent(projectId)}/chat/${id}`,
  );
}

const sessionIdOf = (form: FormData) => formText(form, "sessionId") ?? "";

export async function stopChatAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await stopChatSession(getDb(), access, sessionIdOf(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.stopped);
}

export async function chatModeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await setChatMode(
      getDb(),
      access,
      sessionIdOf(form),
      formText(form, "mode") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.modeChanged);
}

export async function pollChatAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    const result = await pollChatNow(getDb(), access, sessionIdOf(form));
    refresh();
    if (result.status === "skipped")
      return {
        status: "error",
        message: c.notDue,
        fieldErrors: {},
        values: {},
      };
    if (result.status === "failed")
      return {
        status: "error",
        message: messages.carryon.errors.youtube_unavailable,
        fieldErrors: {},
        values: {},
      };
  } catch (error) {
    return carryonFailure(error, form);
  }
  return successState(c.checked);
}

export async function approveReplyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await approveDraft(getDb(), access, formText(form, "draftId") ?? "", {
      text: formText(form, "text"),
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.approved);
}

export async function discardReplyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await discardDraft(getDb(), access, formText(form, "draftId") ?? "");
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.discarded);
}

export async function handledAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await markChatMessageHandled(
      getDb(),
      access,
      formText(form, "messageId") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.markedHandled);
}

export async function teacherReplyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await replyToChatMessage(
      getDb(),
      access,
      formText(form, "messageId") ?? "",
      { text: formText(form, "text") ?? "" },
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  refresh();
  return successState(c.teacherReplied);
}
