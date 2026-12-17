"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  askAssistant,
  AssistantError,
  AssistantQuestionError,
  setAssistantBudget,
  type AssistantAnswer,
} from "@/modules/assistant";
import { requirePermission } from "@/modules/identity-access/context";
import { successState, type FormState } from "@/modules/organisation";

const m = messages.assistant;

export type AskState =
  | { status: "idle" }
  | { status: "answered"; question: string; answer: AssistantAnswer }
  | { status: "error"; question: string; message: string };

/** Asks the assistant (Phase 48). The service checks `assistant.use`, the budget and every tool's own permission. */
export async function askAssistantAction(
  _previous: AskState,
  form: FormData,
): Promise<AskState> {
  const access = await requirePermission("assistant.use");
  const raw = form.get("question");
  const question = typeof raw === "string" ? raw : "";
  try {
    const answer = await askAssistant(getDb(), access, question);
    return { status: "answered", question, answer };
  } catch (error) {
    if (error instanceof AssistantQuestionError)
      return { status: "error", question, message: m.errors.question };
    if (error instanceof AssistantError)
      return { status: "error", question, message: m.errors[error.code] };
    // Log the kind only: never the question.
    console.error("assistant_failed", (error as Error)?.name ?? "unknown");
    return { status: "error", question, message: m.errors.provider_failed };
  }
}

export async function setAssistantBudgetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("assistant.manage");
  const raw = form.get("usd");
  try {
    await setAssistantBudget(
      getDb(),
      access,
      typeof raw === "string" ? raw : "",
    );
  } catch (error) {
    if (error instanceof ZodError)
      return {
        status: "error",
        message: error.issues[0]?.message ?? m.budgetLabel,
        fieldErrors: { usd: error.issues[0]?.message ?? "" },
        values: { usd: typeof raw === "string" ? raw : "" },
      };
    throw error;
  }
  revalidatePath("/admin/assistant");
  return successState(m.budgetSaved);
}
