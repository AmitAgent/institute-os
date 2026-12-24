import { messages } from "@/lib/messages";
import type { PracticeQuestionView } from "./practice";

/**
 * What the read-aloud button says for one practice question. Pure text, no browser and no database. The input type
 * leaves out the expected answer and the child's own response, so neither can be spoken.
 */
export type SpokenQuestion = Pick<
  PracticeQuestionView,
  "type" | "prompt" | "options" | "hint"
> & { feedback: { text: string }[] };

export type SpeechLanguage = "hi-IN" | "en-IN";

const m = messages.practice;

/** Emojis and picture symbols such as ● or ★. The triangle sign △ stays, as geometry questions use it. */
const SYMBOL = String.raw`[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u25A0-\u25B2\u25B4-\u27BF]`;
/**
 * A whole emoji: a keycap, a flag letter, or a symbol with its skin tone and joined parts. A joiner is removed only
 * inside an emoji, because Hindi spelling uses the same character.
 */
const EMOJI = new RegExp(
  String.raw`[0-9#*]\uFE0F?\u20E3|[\u{1F1E6}-\u{1F1FF}]|${SYMBOL}(?:[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\u200D(?=${SYMBOL}))*`,
  "gu",
);
const BLANK = /_{2,}/g;

/** Text without emojis; "" when only emojis and punctuation were there. */
function withoutEmojis(text: string): string {
  const rest = text.replace(EMOJI, " ");
  if (rest === text) return text.trim();
  if (!/[\p{L}\p{N}_]/u.test(rest)) return "";
  // Commas between removed pictures would be heard as one pause each, which gives away how many there were.
  return rest
    .replace(/([,;、·|])(?:\s*[,;、·|])+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** The True/False label a child sees and hears. The saved value stays "True" or "False". */
export function trueFalseLabel(value: string, language: string): string {
  const labels =
    language === "hi"
      ? { true: m.trueLabelHi, false: m.falseLabelHi }
      : { true: m.trueLabel, false: m.falseLabel };
  const key = value.trim().toLowerCase();
  return key === "true" || key === "false" ? labels[key] : value;
}

/** Hindi for Hindi activities, and for Hinglish ones written in Devanagari; otherwise Indian English. */
export function speechLanguage(
  q: SpokenQuestion,
  language: string,
): SpeechLanguage {
  if (language === "hi") return "hi-IN";
  if (language !== "hinglish") return "en-IN";
  const visible = [
    q.prompt,
    ...q.options,
    q.hint ?? "",
    ...q.feedback.map((f) => f.text),
  ].join(" ");
  return /\p{Script=Devanagari}/u.test(visible) ? "hi-IN" : "en-IN";
}

/** The pieces to speak, in order: prompt, options, then the hint and feedback already on the screen. */
export function spokenParts(q: SpokenQuestion, language: string): string[] {
  const words = m.readAloud.spoken[speechLanguage(q, language)];
  const clean = (text: string) =>
    withoutEmojis(text)
      .replace(BLANK, ` ${words.blank} `)
      .replace(/ {2,}/g, " ")
      .trim();

  let options: string[] = [];
  if (q.type === "true_false")
    options = ["True", "False"].map((v) => trueFalseLabel(v, language));
  else if (q.type === "multiple_choice") {
    const cleaned = q.options.map(clean);
    options = cleaned.some(Boolean)
      ? cleaned.map((text) => text || words.picture)
      : cleaned.length
        ? [words.lookAtPictures]
        : [];
  }
  const hint = q.hint ? clean(q.hint) : "";
  return [
    clean(q.prompt) || words.lookAtPictures,
    ...options,
    ...(hint ? [`${words.hint}. ${hint}`] : []),
    ...q.feedback.map((f) => clean(f.text)).filter(Boolean),
  ];
}

/** The best voice for a language: the same region first, then the same language. Android writes "hi_IN". */
export function pickVoice<V extends { lang: string }>(
  voices: readonly V[],
  language: SpeechLanguage,
): V | null {
  const tag = (v: V) => v.lang.replace("_", "-").toLowerCase();
  const wanted = language.toLowerCase();
  const base = wanted.slice(0, 2);
  return (
    voices.find((v) => tag(v) === wanted) ??
    voices.find((v) => tag(v).split("-")[0] === base) ??
    null
  );
}
