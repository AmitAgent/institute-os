"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  askAssistant,
  AssistantError,
  AssistantQuestionError,
  clearMyRecentQuestions,
  clearQuestionRequests,
  pickAssistant,
  QuestionRequestsOffError,
  requestQuestion,
  setAssistantBudget,
  setAssistantSettings,
  setRoleSettings,
  validConversation,
  type AssistantAnswer,
} from "@/modules/assistant";
import type { RoleAskAction } from "@/components/assistant/role-assistant";
import { answerRoleQuestion } from "@/components/assistant/role-action";
import {
  getRequestMaintenance,
  MAINTENANCE_PATH,
  requirePermission,
} from "@/modules/identity-access/context";
import { successState, type FormState } from "@/modules/organisation";

const m = messages.assistant;

export type AskState =
  | { status: "idle" }
  | { status: "answered"; question: string; answer: AssistantAnswer }
  | { status: "error"; question: string; message: string };

const text = (form: FormData, key: string) => {
  const raw = form.get(key);
  return typeof raw === "string" ? raw : "";
};

function failed(question: string, error: unknown): AskState {
  if (error instanceof AssistantQuestionError)
    return { status: "error", question, message: m.errors.question };
  if (error instanceof AssistantError)
    return { status: "error", question, message: m.errors[error.code] };
  // Log the kind only: never the question.
  console.error("assistant_failed", (error as Error)?.name ?? "unknown");
  return { status: "error", question, message: m.errors.provider_failed };
}

/**
 * Asks the assistant (Phases 48 and 52). The service checks `assistant.use`, the budget and every tool's own
 * permission. The page path is used only to find the screen's fixed key; the conversation id keys follow-up memory.
 */
export async function askAssistantAction(
  _previous: AskState,
  form: FormData,
): Promise<AskState> {
  const access = await requirePermission("assistant.use");
  const question = text(form, "question");
  try {
    const answer = await askAssistant(getDb(), access, question, undefined, {
      pathname: text(form, "pathname").slice(0, 300) || null,
      conversationId: validConversation(text(form, "conversationId")),
    });
    return { status: "answered", question, answer };
  } catch (error) {
    return failed(question, error);
  }
}

/** A name tapped in a pick list: runs the same question for it, with no new model call. */
export async function pickAssistantAction(
  conversationId: string,
  token: string,
  label: string,
): Promise<AskState> {
  const access = await requirePermission("assistant.use");
  const conversation = validConversation(conversationId);
  const question = label.slice(0, 200);
  if (!conversation || !/^[a-z0-9]{8,16}$/.test(token))
    return { status: "error", question, message: m.errors.provider_failed };
  try {
    const answer = await pickAssistant(getDb(), access, conversation, token);
    return { status: "answered", question, answer };
  } catch (error) {
    return failed(question, error);
  }
}

/** “Request this question” (when the owner allows it): the text only. */
export async function requestQuestionAction(
  question: string,
): Promise<{ ok: boolean }> {
  const access = await requirePermission("assistant.use");
  try {
    await requestQuestion(getDb(), access, question);
    return { ok: true };
  } catch (error) {
    if (error instanceof QuestionRequestsOffError) return { ok: false };
    throw error;
  }
}

export async function clearMyRecentAction(): Promise<void> {
  const access = await requirePermission("assistant.use");
  await clearMyRecentQuestions(getDb(), access);
  revalidatePath("/admin/assistant");
}

export async function setAssistantBudgetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("assistant.manage");
  const raw = text(form, "usd");
  try {
    await setAssistantBudget(getDb(), access, raw);
  } catch (error) {
    if (error instanceof ZodError)
      return {
        status: "error",
        message: error.issues[0]?.message ?? m.budgetLabel,
        fieldErrors: { usd: error.issues[0]?.message ?? "" },
        values: { usd: raw },
      };
    throw error;
  }
  revalidatePath("/admin/assistant");
  return successState(m.budgetSaved);
}

export async function setAssistantSettingsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("assistant.manage");
  const on = (key: string) => form.get(key) === "on";
  await setAssistantSettings(getDb(), access, {
    openDirectly: on("openDirectly"),
    aiSummary: on("aiSummary"),
    keepRecent: on("keepRecent"),
    collectRequests: on("collectRequests"),
  });
  revalidatePath("/admin/assistant");
  return successState(m.settingsSaved);
}

export async function clearQuestionRequestsAction(): Promise<void> {
  const access = await requirePermission("assistant.manage");
  await clearQuestionRequests(getDb(), access);
  revalidatePath("/admin/assistant");
}

/** The owner's switches and daily limit for the teacher and student assistants (Phase 91, ADR-0100). */
export async function setRoleSettingsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("assistant.manage");
  const raw = text(form, "roleDailyLimit");
  try {
    await setRoleSettings(getDb(), access, {
      teacherAssistant: form.get("teacherAssistant") === "on",
      studentAssistant: form.get("studentAssistant") === "on",
      roleDailyLimit: raw,
    });
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    const message = error.issues[0]?.message ?? m.role.dailyLimit;
    return {
      status: "error",
      message,
      fieldErrors: { roleDailyLimit: message },
      values: { roleDailyLimit: raw },
    };
  }
  revalidatePath("/admin/assistant");
  return successState(m.settingsSaved);
}

/** A teacher's question (Phase 91). The service checks the switch, the person's classes and every screen again. */
export const askTeacherAssistantAction: RoleAskAction = async (input) => {
  const access = await requirePermission("portal.admin.access");
  // Teaching goes on while the institute is blocked; the assistant does not (ADR-0062).
  if ((await getRequestMaintenance())?.state === "blocked")
    redirect(MAINTENANCE_PATH);
  return answerRoleQuestion(access, "teacher", input);
};
