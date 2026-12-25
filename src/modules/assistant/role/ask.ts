import type { Database } from "@/lib/db";
import type { TextProvider } from "@/integrations/ai-providers";
import type { RoleAudience } from "@/lib/db/schema/assistant";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { whoAmI } from "@/modules/student-portal/me";
import { languageOf, QUESTION_MAX, type AnswerLanguage } from "../prompt";
import { loadRoleSettings } from "../settings";
import { runAssistantModel } from "../usage";
import { parseRoleChoice } from "./choice";
import { cleanForModel } from "./clean";
import {
  lazyScope,
  NOT_YOURS,
  runScreenTool,
  type ScreenEnv,
  type ScreenResult,
} from "./env";
import { answerRequest, chooseRequest } from "./prompt";
import { hereFor, openScreens, pageOf, sourceHref } from "./registry";
import { groupsTaught } from "./scope";
import { myOpenWork } from "./student-screens";

/**
 * The teacher and student assistants (Phase 91, ADR-0100).
 *
 * 1. The model picks up to three of the screens this person may open.
 * 2. The server reads them as this person: the screen's permission, then own classes (teachers) or own records
 *    (students). What a screen would not show is not in the results, whatever the question says.
 * 3. The model writes the answer from those results. This call has no tools.
 *
 * Only the usage row is kept: never the question, the records or the answer.
 */
export class RoleQuestionError extends Error {
  constructor() {
    super(`Ask in one to ${QUESTION_MAX} characters.`);
    this.name = "RoleQuestionError";
  }
}

export type RoleAnswer = {
  /** `offTopic` and `unclear` are fixed replies written by the page, not by the model. */
  status: "answer" | "offTopic" | "unclear";
  language: AnswerLanguage;
  text: string;
  /** The screens that were read; `href` is null when the screen needs a record that is not on this page. */
  sources: { label: string; href: string | null }[];
};

const ANSWER_MAX = 6_000;

/**
 * Whether this person has this assistant now: the owner's switch, and a teacher with an assigned class or batch (who does not
 * already have the owner's assistant) or a sign-in linked to a student. Parents never do.
 */
export async function hasRoleAssistant(
  db: Database,
  context: AccessContext,
  audience: RoleAudience,
): Promise<boolean> {
  const settings = await loadRoleSettings(db, context.tenantId);
  if (audience === "student")
    return (
      settings.studentAssistant &&
      can(context, "portal.student.access") &&
      (await whoAmI(db, context)) !== null
    );
  return (
    settings.teacherAssistant &&
    can(context, "portal.admin.access") &&
    !can(context, "assistant.use") &&
    (await groupsTaught(db, context)).length > 0
  );
}

const question = (text: string) => {
  const q = text.replace(/\s+/g, " ").trim();
  if (!q || q.length > QUESTION_MAX) throw new RoleQuestionError();
  return q;
};

export async function askRoleAssistant(
  db: Database,
  context: AccessContext,
  audience: RoleAudience,
  input: {
    question: string;
    previous?: string | null;
    pathname?: string | null;
  },
  provider?: TextProvider,
): Promise<RoleAnswer> {
  if (!(await hasRoleAssistant(db, context, audience)))
    throw new AccessDeniedError();
  const q = question(input.question);
  const previous = input.previous?.trim().slice(0, QUESTION_MAX) || null;
  const language = languageOf(q);
  const { roleDailyLimit: dailyLimit } = await loadRoleSettings(
    db,
    context.tenantId,
  );
  const today = await institutionToday(db, context.tenantId);
  const screens = openScreens(audience, context);
  const open = new Map(screens.map((s) => [s.key, s]));
  const page = pageOf(audience, input.pathname);

  const chosen = (text: string) => {
    const choice = parseRoleChoice(text);
    return choice && "calls" in choice ? choice.calls : [];
  };
  const { text } = await runAssistantModel(
    db,
    context,
    chooseRequest({
      audience,
      screens,
      question: q,
      previous,
      today,
      page: page && open.has(page.screen.key) ? page.screen.key : null,
    }),
    () => [],
    provider,
    {
      audience,
      step: "choose",
      dailyLimit,
      // Only real screens of this person's are written down, whatever the model named.
      screensOf: (t) => [
        ...new Set(
          chosen(t).flatMap((c) => (open.has(c.screen) ? [c.screen] : [])),
        ),
      ],
    },
  );
  const choice = parseRoleChoice(text);
  const fixed = (status: "offTopic" | "unclear"): RoleAnswer => ({
    status,
    language,
    text: "",
    sources: [],
  });
  if (!choice) return fixed("unclear");
  if ("offTopic" in choice) return fixed("offTopic");

  const scope = lazyScope(db, context);
  const results: (ScreenResult & { name: string })[] = [];
  const sources: RoleAnswer["sources"] = [];
  for (const call of "calls" in choice ? choice.calls : []) {
    const screen = open.get(call.screen);
    if (!screen) {
      // Not offered to this person: the same words as a record that is not theirs.
      results.push({
        key: call.screen,
        name: "Not available",
        ok: false,
        data: { note: NOT_YOURS },
      });
      continue;
    }
    const here = hereFor(screen.key, page);
    const env: ScreenEnv = {
      db,
      context,
      today,
      args: call.args,
      here,
      scope,
    };
    const result = await runScreenTool(
      env,
      screen.key,
      screen.permission,
      screen.tool,
    );
    results.push({ ...result, name: screen.en });
    if (result.ok)
      sources.push({ label: screen[language], href: sourceHref(screen, here) });
  }

  const read = results.flatMap((r) => (r.ok ? [r.key] : []));
  const answer = await runAssistantModel(
    db,
    context,
    answerRequest({
      audience,
      question: q,
      previous,
      today,
      results,
      openWork:
        audience === "student" && !read.includes("student-homework")
          ? cleanForModel(await myOpenWork({ db, context }))
          : null,
    }),
    () => [],
    provider,
    {
      audience,
      step: "answer",
      dailyLimit,
      screensOf: () => [...new Set(read)],
    },
  );
  return {
    status: "answer",
    language,
    text: answer.text.trim().slice(0, ANSWER_MAX),
    sources: [...new Map(sources.map((s) => [s.label, s])).values()],
  };
}
