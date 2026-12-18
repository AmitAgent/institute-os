import type { Database } from "@/lib/db";
import type { AssistantToolName } from "@/lib/db/schema/assistant";
import type { AccessContext } from "@/modules/identity-access/policy";
import type { PickTarget, Slots } from "./memory";
import type { AnswerLanguage } from "./prompt";
import type { ScreenMatch } from "./screens";
import type { AssistantSettingsView } from "./settings";
import type { AnswerText } from "./text";

/**
 * What the assistant shows (Phase 48, widened in Phase 52, ADR-0060). Built by the server from templates and real
 * numbers; the model never writes any of it (the optional AI summary is shown apart and marked).
 */
export type AssistantLink = { href: string; label: string };
/** A table cell: text, or text with a link or a phone number to tap (numbers only with `assistant.contacts`). */
export type Cell = string | { text: string; href?: string; tel?: string };
export type AnswerTable = {
  columns: string[];
  rows: Cell[][];
  /** All rows the source has; when more than shown, `more` links to the full screen or its CSV. */
  total: number;
};

export type AssistantProposal =
  | {
      kind: "absenceAlert";
      sessionId: string;
      groupLabel: string;
      day: string;
      absent: number;
    }
  | { kind: "task"; title: string; dueOn: string | null };

export type AssistantPart = {
  tool: AssistantToolName | null;
  status: "answer" | "refused" | "pick";
  title: string | null;
  lines: string[];
  table: AnswerTable | null;
  /** The screen the numbers come from. */
  source: AssistantLink | null;
  /** “Show all”, CSV or PDF. */
  more: AssistantLink[];
  /** A screen to go to (openScreen, runReport, prepareAction). `auto`: the owner lets it open straight away. */
  go: (AssistantLink & { auto: boolean }) | null;
  /** Several matches: tap one to run the same question for it (no new model call). */
  picks: { token: string; label: string }[];
  /** A help article's sections (explainFeature). */
  sections: { heading: string; lines: string[] }[];
  /** Fields still needed on a prepared form. */
  missing: string[];
  proposal: AssistantProposal | null;
  /** Counts and totals only (never names), for the optional AI summary. Not shown as such. */
  facts: Record<string, number>;
};

export type AssistantAnswer = {
  status: "answer" | "refused" | "unknown" | "error";
  language: AnswerLanguage;
  tools: AssistantToolName[];
  parts: AssistantPart[];
  /** The optional AI summary, written from `facts` only and marked as such. */
  summary: string | null;
  /** For “I don't know”: what can be asked. */
  examples: string[];
  /** The owner allows “request this question”. */
  canRequest: boolean;
};

export type ToolEnv = {
  db: Database;
  context: AccessContext;
  language: AnswerLanguage;
  t: AnswerText;
  today: string;
  screen: ScreenMatch | null;
  slots: Slots;
  settings: AssistantSettingsView;
  /** Pick-list targets made while running; kept in memory so a tap can finish the question. */
  picks: Record<string, PickTarget>;
};

export function emptyPart(
  tool: AssistantToolName | null,
  status: AssistantPart["status"] = "answer",
): AssistantPart {
  return {
    tool,
    status,
    title: null,
    lines: [],
    table: null,
    source: null,
    more: [],
    go: null,
    picks: [],
    sections: [],
    missing: [],
    proposal: null,
    facts: {},
  };
}

export function part(
  tool: AssistantToolName | null,
  values: Partial<AssistantPart>,
): AssistantPart {
  return { ...emptyPart(tool), ...values };
}

export function plainAnswer(
  language: AnswerLanguage,
  status: AssistantAnswer["status"],
  line: string,
  tool: AssistantToolName | null = null,
): AssistantAnswer {
  return {
    status,
    language,
    tools: tool ? [tool] : [],
    parts: [
      part(tool, {
        status: status === "refused" ? "refused" : "answer",
        lines: [line],
      }),
    ],
    summary: null,
    examples: [],
    canRequest: false,
  };
}

/** A refusal or a "not found" that ends one tool with a plain line. */
export class Refusal extends Error {
  constructor(readonly line: string) {
    super("refused");
  }
}

/** Several records match what Sir said: show a pick list instead of guessing. */
export class PickNeeded extends Error {
  constructor(
    readonly line: string,
    readonly options: PickTarget[],
  ) {
    super("pick");
  }
}

export const ROW_LIMIT = 20;

export function table(
  columns: string[],
  rows: Cell[][],
  total = rows.length,
): AnswerTable | null {
  if (rows.length === 0) return null;
  return { columns, rows: rows.slice(0, ROW_LIMIT), total };
}
