import { z } from "zod";
import type { TextRequest } from "@/integrations/ai-providers";
import { zonedInputToDate, dateToZonedInput } from "./zoned-time";

/** Pure parts of the weekly AutoPilot (Phase 38, ADR-0045, README §26): weeks, pause rules, prompts, answer checks. */
export const AUTOPILOT_CATEGORIES = [
  "science",
  "maths",
  "general_knowledge",
  "technology",
  "reasoning",
  "exam_preparation",
  "study_tips",
  "curriculum",
] as const;
export type AutopilotCategory = (typeof AUTOPILOT_CATEGORIES)[number];

const CATEGORY_TEXT: Record<AutopilotCategory, string> = {
  science: "science facts",
  maths: "mathematics concepts and tricks",
  general_knowledge: "general knowledge",
  technology: "technology and AI explainers",
  reasoning: "logical reasoning",
  exam_preparation: "exam preparation",
  study_tips: "student learning tips",
  curriculum: "curriculum-related topics",
};

/** The ISO week (e.g. 2026-W51) and the local date of a moment, in a time zone. */
export function isoWeekOf(
  date: Date,
  timeZone: string,
): { week: string; localDate: string; weekday: number } {
  const localDate = dateToZonedInput(date, timeZone).slice(0, 10);
  const d = new Date(`${localDate}T00:00:00Z`);
  const weekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const thursday = new Date(d.getTime() + (4 - weekday) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const weekNo =
    1 +
    Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000));
  return {
    week: `${year}-W${String(weekNo).padStart(2, "0")}`,
    localDate,
    weekday,
  };
}

/** When this week's video should be ready: the chosen weekday and time of the week `now` falls in. */
export function plannedFor(
  now: Date,
  timeZone: string,
  weekday: number,
  time: string,
): Date {
  const { localDate, weekday: today } = isoWeekOf(now, timeZone);
  const day = new Date(
    new Date(`${localDate}T00:00:00Z`).getTime() +
      (weekday - today) * 86_400_000,
  );
  return zonedInputToDate(
    `${day.toISOString().slice(0, 10)}T${time}`,
    timeZone,
  )!;
}

export function isPaused(
  localDate: string,
  from: string | null,
  until: string | null,
): boolean {
  return (
    from !== null && until !== null && localDate >= from && localDate <= until
  );
}

/** Lower case, letters and digits only: "Why is the sky blue?" and "why is the SKY blue" are the same topic. */
export function topicKey(topic: string): string {
  return topic
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const LANG = { en: "English", hi: "Hindi (Devanagari script)" } as const;

export function topicRequest(input: {
  categories: AutopilotCategory[];
  audience: string;
  language: "en" | "hi";
  format: "short" | "long_form" | "ai_selected";
  recent: string[];
}): TextRequest {
  return {
    system: [
      "You suggest topics for one educational YouTube video for an Indian coaching institute's channel.",
      "Suggest five distinct, specific, accurate and useful topics, suitable for students. No current-affairs or",
      "political topics, nothing about named people or brands, nothing that needs facts newer than your training.",
      'Answer with JSON only: {"topics":[{"title":"...","category":"<one of the given keys>","format":"short"|"long_form"}]}.',
      "A short is under one minute and explains one idea; long_form is 5 to 10 minutes.",
    ].join(" "),
    prompt: [
      `Categories (keys): ${input.categories.map((c) => `${c} = ${CATEGORY_TEXT[c]}`).join("; ")}`,
      `Audience: ${input.audience || "school and competitive-exam students"}`,
      `Language of the video: ${LANG[input.language]}`,
      input.format === "ai_selected"
        ? "Choose the better format per topic."
        : `Format: ${input.format}`,
      input.recent.length
        ? `Do not repeat or closely resemble these earlier topics:\n${input.recent.map((t) => `- ${t}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    maxOutputTokens: 800,
    temperature: 0.8,
  };
}

const topicAnswer = z.object({
  topics: z
    .array(
      z.object({
        title: z.string(),
        category: z.string(),
        format: z.string().optional(),
      }),
    )
    .max(10),
});

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The first suggested topic that is in an allowed category and not a repeat. Null when none is usable: the stage
 * fails rather than make a weak or repeated video (README §26.7).
 */
export function pickTopic(
  text: string,
  input: {
    categories: AutopilotCategory[];
    format: "short" | "long_form" | "ai_selected";
    used: Set<string>;
  },
): {
  title: string;
  category: AutopilotCategory;
  contentType: "short" | "long_form";
} | null {
  const parsed = topicAnswer.safeParse(extractJson(text));
  if (!parsed.success) return null;
  for (const t of parsed.data.topics) {
    const title = t.title
      .replace(/[<>\r\n]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (title.length < 5 || title.length > 200) continue;
    if (!(input.categories as string[]).includes(t.category)) continue;
    const key = topicKey(title);
    if (input.used.has(key)) continue;
    const contentType =
      input.format !== "ai_selected"
        ? input.format
        : t.format === "long_form"
          ? "long_form"
          : "short";
    return { title, category: t.category as AutopilotCategory, contentType };
  }
  return null;
}

export function scriptRequest(input: {
  topic: string;
  contentType: "short" | "long_form";
  language: "en" | "hi";
  audience: string;
}): TextRequest {
  return {
    system: [
      "You write a script for one educational YouTube video, to be checked and recorded by a teacher.",
      "Accurate, simple and friendly; no exaggeration, no clickbait, no invented statistics or quotations.",
      "Mark every factual claim the teacher should double-check with [CHECK] at the end of its line.",
      "Plain text with short sections: HOOK, MAIN, RECAP, and for long_form also ON SCREEN notes. No markdown.",
    ].join(" "),
    prompt: [
      `Topic: ${input.topic}`,
      `Format: ${input.contentType === "short" ? "a Short under 60 seconds (about 130 words)" : "a 5 to 10 minute video"}`,
      `Language: ${LANG[input.language]}`,
      `Audience: ${input.audience || "school and competitive-exam students"}`,
    ].join("\n"),
    maxOutputTokens: input.contentType === "short" ? 700 : 3000,
    temperature: 0.4,
  };
}

/** The script as stored: no markup, at most 20 000 characters, at least a few lines. */
export function cleanScript(text: string): string | null {
  const cleaned = text
    .replace(/[<>]/g, "")
    .replace(/\r/g, "")
    .trim()
    .slice(0, 20000);
  return cleaned.length >= 80 ? cleaned : null;
}
