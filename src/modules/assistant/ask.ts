import type { Database } from "@/lib/db";
import type { TextProvider } from "@/integrations/ai-providers";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import {
  plainAnswer,
  type AssistantAnswer,
  type AssistantPart,
  type ToolEnv,
} from "./answer";
import {
  callSchema,
  parseChoice,
  toolNamesOf,
  type Choice,
  type ToolCall,
} from "./choice";
import {
  filledSlots,
  loadSlots,
  saveSlots,
  type MemoryKey,
  type PickTarget,
  type Slots,
} from "./memory";
import {
  assistantRequest,
  languageOf,
  QUESTION_MAX,
  type AnswerLanguage,
} from "./prompt";
import { applyPick } from "./resolve";
import { matchScreen, type ScreenMatch } from "./screens";
import {
  keepRecentQuestion,
  loadAssistantSettings,
  type AssistantSettingsView,
} from "./settings";
import { cleanSummary, summaryRequest } from "./ai-summary";
import { examplesFor, fallbackCalls, normaliseQuestion } from "./fallback";
import { textFor } from "./text";
import { runCall } from "./tools";
import { AssistantError, runAssistantModel } from "./usage";

/**
 * Ask Sir's personal assistant (Phase 48 ADR-0056, Phase 52 ADR-0060). Needs `assistant.use`.
 *
 * 1. The question (at most 500 characters) goes to the model with fixed instructions, today's date, the KEY of the
 *    screen Sir is on and the NAMES of the filled follow-up slots: nothing else.
 * 2. The model's reply must be ONE strict JSON object: one tool call or up to three; anything else is "I don't know",
 *    with the list of what can be asked.
 * 3. The server runs the calls in order with this member's own access and writes the answer from templates, in Hindi
 *    when the question is in Devanagari. Institute data never goes to the model (except the optional AI summary's
 *    counts and totals, off by default).
 *
 * The usage row records tokens, cost and the tools chosen; never the question or the answer. Follow-up memory keeps
 * record ids on the server for 30 minutes. Actions come back as forms to confirm; nothing is changed here.
 */
export class AssistantQuestionError extends Error {
  constructor() {
    super(`Ask in one to ${QUESTION_MAX} characters.`);
    this.name = "AssistantQuestionError";
  }
}

export type AskOptions = {
  /** The browser path of the screen Sir is on; only its fixed screen key is used. */
  pathname?: string | null;
  /** The panel's conversation, for follow-up questions. */
  conversationId?: string | null;
};

function screenFor(
  context: AccessContext,
  pathname: string | null | undefined,
): ScreenMatch | null {
  if (!pathname || pathname.length > 300) return null;
  const match = matchScreen(pathname);
  return match && can(context, match.screen.permission) ? match : null;
}

async function environment(
  db: Database,
  context: AccessContext,
  language: AnswerLanguage,
  screen: ScreenMatch | null,
  slots: Slots,
  settings: AssistantSettingsView,
): Promise<ToolEnv> {
  return {
    db,
    context,
    language,
    t: textFor(language),
    today: await institutionToday(db, context.tenantId),
    screen,
    slots,
    settings,
    picks: {},
  };
}

/** Runs the calls in order and combines their parts into one answer; remembers what follow-ups need. */
async function runCalls(
  env: ToolEnv,
  calls: ToolCall[],
  key: MemoryKey | null,
  provider: TextProvider | undefined,
): Promise<AssistantAnswer> {
  const parts: AssistantPart[] = [];
  for (const call of calls) parts.push(await runCall(env, call));
  const { pending: _old, ...slots } = env.slots;
  void _old;
  const picks = Object.keys(env.picks).length
    ? {
        pending: {
          calls,
          language: env.language,
          screen: env.screen ? pathOf(env.screen) : null,
          picks: env.picks,
        },
      }
    : {};
  await saveSlots(env.db, env.context, key, { ...slots, ...picks });
  const refused = parts.every((p) => p.status === "refused");
  const answer: AssistantAnswer = {
    status: refused ? "refused" : "answer",
    language: env.language,
    tools: calls.map((c) => c.tool),
    parts,
    summary: null,
    examples: [],
    canRequest: false,
  };
  if (env.settings.aiSummary && !refused)
    answer.summary = await aiSummary(env, parts, provider);
  return answer;
}

const pathOf = (screen: ScreenMatch) => screen.screen.path;

/** The optional AI summary, from counts and totals only. A failure just leaves it out. */
async function aiSummary(
  env: ToolEnv,
  parts: AssistantPart[],
  provider: TextProvider | undefined,
): Promise<string | null> {
  const facts: Record<string, number> = {};
  for (const p of parts)
    for (const [k, v] of Object.entries(p.facts))
      if (Number.isFinite(v)) facts[`${p.tool}.${k}`] = v;
  if (Object.keys(facts).length === 0) return null;
  try {
    const { text } = await runAssistantModel(
      env.db,
      env.context,
      summaryRequest(facts, env.language),
      () => [],
      provider,
    );
    return cleanSummary(text);
  } catch {
    return null;
  }
}

export async function askAssistant(
  db: Database,
  context: AccessContext,
  question: string,
  provider?: TextProvider,
  options: AskOptions = {},
): Promise<AssistantAnswer> {
  assertCan(context, "assistant.use");
  const q = question.replace(/\s+/g, " ").trim();
  if (q.length === 0 || q.length > QUESTION_MAX)
    throw new AssistantQuestionError();
  const language = languageOf(q);
  const key = options.conversationId
    ? { conversationId: options.conversationId }
    : null;
  const [settings, slots] = await Promise.all([
    loadAssistantSettings(db, context.tenantId),
    loadSlots(db, context, key),
  ]);
  const screen = screenFor(context, options.pathname);
  const env = await environment(db, context, language, screen, slots, settings);
  let choice: Choice | null = null;
  await runAssistantModel(
    db,
    context,
    assistantRequest(
      normaliseQuestion(q),
      env.today,
      screen?.screen.key ?? null,
      filledSlots(slots),
    ),
    (text) => {
      choice = parseChoice(text);
      return toolNamesOf(choice);
    },
    provider,
  );
  await keepRecentQuestion(db, context, settings, q);
  const chosen = choice as Choice | null;
  if (!chosen || !("calls" in chosen)) {
    // The model let it fall through: try the fixed keyword rules before saying "I don't know".
    const fallback = fallbackCalls(q);
    if (fallback.length) return runCalls(env, fallback, key, provider);
    const t = textFor(language);
    return {
      ...plainAnswer(language, "unknown", t.unknown),
      examples: await examplesFor(env, t.examples),
      canRequest: settings.collectRequests,
    };
  }
  return runCalls(env, chosen.calls, key, provider);
}

/**
 * Sir tapped one name of a pick list: the same calls run again for that record, without another model call. The
 * token must be one this member's conversation was given in the last 30 minutes.
 */
export async function pickAssistant(
  db: Database,
  context: AccessContext,
  conversationId: string,
  token: string,
  provider?: TextProvider,
): Promise<AssistantAnswer> {
  assertCan(context, "assistant.use");
  const key = { conversationId };
  const slots = await loadSlots(db, context, key);
  const pending = slots.pending;
  const target: PickTarget | undefined = pending?.picks[token];
  const language = pending?.language ?? "en";
  if (!pending || !target)
    return plainAnswer(language, "refused", textFor(language).pickExpired);
  const calls = pending.calls
    .map((c) => callSchema.safeParse(c))
    .filter((r) => r.success)
    .map((r) => rewriteForPick(r.data!, target));
  const settings = await loadAssistantSettings(db, context.tenantId);
  const screen = pending.screen ? screenFor(context, pending.screen) : null;
  const env = await environment(db, context, language, screen, slots, settings);
  applyPick(env, target);
  return runCalls(env, calls, key, provider);
}

/** The argument of the picked kind now means "the one just picked". */
function rewriteForPick(call: ToolCall, pick: PickTarget): ToolCall {
  const arg = pick.kind;
  const args = { ...(call.args as Record<string, unknown>) };
  if (typeof args[arg] === "string" && args[arg] !== "current")
    args[arg] = "previous";
  // "Rahul's family" with two guardians: the picked guardian is the one meant.
  if (
    pick.kind === "guardian" &&
    args.guardian === undefined &&
    (call.tool === "familyHistory" || call.tool === "guardianContact")
  )
    args.guardian = "previous";
  return { ...call, args } as ToolCall;
}

export { AssistantError };
