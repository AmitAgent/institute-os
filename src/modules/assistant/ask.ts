import type { Database } from "@/lib/db";
import type { TextProvider } from "@/integrations/ai-providers";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { parseChoice, toolNamesOf, type Choice } from "./choice";
import { assistantRequest, languageOf, QUESTION_MAX } from "./prompt";
import { textFor } from "./text";
import { plainAnswer, runTool, type AssistantAnswer } from "./tools";
import { AssistantError, runAssistantModel } from "./usage";

/**
 * Ask the AI Institute Assistant (Phase 48, ADR-0056). Needs `assistant.use`.
 *
 * 1. The question (at most 500 characters) goes to the model with fixed instructions and today's date: nothing else.
 * 2. The model's reply must be ONE strict JSON choice of a fixed tool; anything else is "I can't help with that".
 * 3. The server runs that tool with this member's own access and writes the answer from templates, in Hindi when the
 *    question is in Devanagari. Institute data never goes to the model.
 *
 * The usage row records tokens, cost and the tool chosen; never the question or the answer. Nothing is written
 * anywhere else: actions come back as proposals to confirm.
 */
export class AssistantQuestionError extends Error {
  constructor() {
    super(`Ask in one to ${QUESTION_MAX} characters.`);
    this.name = "AssistantQuestionError";
  }
}

export async function askAssistant(
  db: Database,
  context: AccessContext,
  question: string,
  provider?: TextProvider,
): Promise<AssistantAnswer> {
  assertCan(context, "assistant.use");
  const q = question.replace(/\s+/g, " ").trim();
  if (q.length === 0 || q.length > QUESTION_MAX)
    throw new AssistantQuestionError();
  const language = languageOf(q);
  const today = await institutionToday(db, context.tenantId);
  let choice: Choice | null = null;
  await runAssistantModel(
    db,
    context,
    assistantRequest(q, today),
    (text) => {
      choice = parseChoice(text);
      return toolNamesOf(choice);
    },
    provider,
  );
  const chosen = choice as Choice | null;
  if (!chosen || chosen.tool === "none")
    return plainAnswer(language, "unknown", textFor(language).unknown);
  return runTool(db, context, chosen, language);
}

export { AssistantError };
