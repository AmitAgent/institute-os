import type { Question } from "./activity-content";

/**
 * Checking a student's answer and the words a child is shown afterwards (Phase 62, ADR-0067). Pure functions: no
 * database, no network, no AI. The expected answer never leaves the server while a student is practising.
 *
 * - `understood`: the answer matches what the teacher reviewed.
 * - `not_yet`: a closed question (true/false, choice, fill in the blank) that does not match. The child is shown the
 *   teacher-reviewed feedback for that question, which names the likely mistake and the next step.
 * - `teacher_to_review`: an open answer, or a short answer that does not match word for word. A correct answer can be
 *   worded differently, so the child is never told it is not right: the teacher reads it.
 * - `unanswered`: nothing was written; nothing is recorded or shown.
 */
export type CheckOutcome =
  "understood" | "not_yet" | "teacher_to_review" | "unanswered";

export const MAX_RESPONSE_LENGTH = 1000;

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

export class ResponseInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResponseInputError";
  }
}

/** Text for comparing answers: Unicode-normalised, lower case, single spaces, no trailing full stop. */
export function normaliseAnswer(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!,;:।]+$/u, "")
    .trim();
}

/** A plain number, decimal or simple fraction (`3/4`), or null. */
function numberOf(normalised: string): number | null {
  const plain = /^-?\d+(\.\d+)?$/.exec(normalised);
  if (plain) return Number(normalised);
  const fraction = /^(-?\d+)\s*\/\s*(\d+)$/.exec(normalised);
  if (fraction && Number(fraction[2]) !== 0)
    return Number(fraction[1]) / Number(fraction[2]);
  return null;
}

function sameAnswer(response: string, expected: string): boolean {
  const a = normaliseAnswer(response);
  const b = normaliseAnswer(expected);
  if (!a || !b) return false;
  if (a === b) return true;
  const na = numberOf(a);
  const nb = numberOf(b);
  return na !== null && nb !== null && Math.abs(na - nb) < 1e-9;
}

/** Whether a student's text is acceptable to store for this question; throws a message a child can read. */
export function validateResponse(question: Question, response: string): string {
  const text = response.replace(/\r\n/g, "\n").trim();
  if (text.length > MAX_RESPONSE_LENGTH)
    throw new ResponseInputError(
      `Keep the answer to ${MAX_RESPONSE_LENGTH} characters.`,
    );
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
    throw new ResponseInputError("That answer has characters we cannot save.");
  if (!text) return "";
  if (question.type === "true_false" && !/^(true|false)$/i.test(text))
    throw new ResponseInputError("Choose True or False.");
  if (
    question.type === "multiple_choice" &&
    !question.options.some((o) => o.toLowerCase() === text.toLowerCase())
  )
    throw new ResponseInputError("Choose one of the options.");
  return text;
}

export function checkAnswer(
  question: Question,
  response: string,
): CheckOutcome {
  const text = response.trim();
  if (!text) return "unanswered";
  const expected = question.answer.trim();
  switch (question.type) {
    case "true_false":
    case "multiple_choice":
      return sameAnswer(text, expected) ? "understood" : "not_yet";
    case "fill_blank":
      if (!expected) return "teacher_to_review";
      return sameAnswer(text, expected) ? "understood" : "not_yet";
    case "short_answer":
      if (!expected) return "teacher_to_review";
      return sameAnswer(text, expected) ? "understood" : "teacher_to_review";
    default:
      return "teacher_to_review";
  }
}

// ------------------------------------------------------------ encouragement

export type EncouragementKind =
  "understood" | "review" | "finished" | "improved" | "again";

/**
 * The only encouragement a child is shown (besides a teacher's own words). It praises effort and improvement against
 * the child's own earlier try: no points, ranks, streaks, comparisons with others, or "wrong". Written to be read and
 * changed by the owner and teachers; a test keeps comparison words out.
 */
export const ENCOURAGEMENT: Record<
  "en" | "hi",
  Record<EncouragementKind, readonly string[]>
> = {
  en: {
    understood: [
      "That is right. Well done for working it out.",
      "Correct. Good thinking.",
      "Yes, that matches. Nice effort.",
    ],
    review: [
      "Thank you for writing this out. Your teacher will read it.",
      "Your answer is saved. Your teacher will look at it with you.",
      "Good effort in writing this. Your teacher will read your answer.",
    ],
    finished: [
      "You finished this practice. Every try helps you learn.",
      "Well done for completing this. Practice makes things easier.",
      "You stayed with it until the end. That matters.",
    ],
    improved: [
      "You understood more this time than last time. Your practice is working.",
      "That is better than your last try. Keep going at your own pace.",
      "You are growing in this topic. Well done for trying again.",
    ],
    again: [
      "Thank you for practising again. Trying again is how learning sticks.",
      "You came back to practise. That is a good habit.",
      "Another try is another step forward.",
    ],
  },
  hi: {
    understood: [
      "सही! इसे सोचकर हल करने के लिए शाबाश।",
      "बिल्कुल सही। अच्छी सोच।",
      "हाँ, यह सही है। अच्छी कोशिश।",
    ],
    review: [
      "इसे लिखने के लिए धन्यवाद। आपके शिक्षक इसे पढ़ेंगे।",
      "आपका उत्तर सुरक्षित है। शिक्षक इसे देखेंगे।",
      "लिखने की अच्छी कोशिश। शिक्षक आपका उत्तर पढ़ेंगे।",
    ],
    finished: [
      "आपने यह अभ्यास पूरा किया। हर कोशिश से सीखने में मदद मिलती है।",
      "इसे पूरा करने के लिए शाबाश। अभ्यास से सब आसान होता है।",
      "आप अंत तक डटे रहे। यह बहुत मायने रखता है।",
    ],
    improved: [
      "इस बार आपने पिछली बार से ज़्यादा समझा। आपका अभ्यास काम कर रहा है।",
      "यह पिछली कोशिश से बेहतर है। अपनी गति से आगे बढ़ते रहें।",
      "आप इस विषय में आगे बढ़ रहे हैं। दोबारा कोशिश करने के लिए शाबाश।",
    ],
    again: [
      "फिर से अभ्यास करने के लिए धन्यवाद। दोबारा कोशिश से ही सीख पक्की होती है।",
      "आप फिर अभ्यास करने आए। यह अच्छी आदत है।",
      "हर नई कोशिश एक कदम आगे है।",
    ],
  },
};

/** The same seed always picks the same line, so a retry shows the same words. */
function pick(lines: readonly string[], seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return lines[(hash >>> 0) % lines.length]!;
}

export function encouragement(
  kind: EncouragementKind,
  language: string,
  seed: string,
): string {
  return pick(ENCOURAGEMENT[language === "hi" ? "hi" : "en"][kind], seed);
}

/** Every line in the bank (for the review page and the tests). */
export function allEncouragement(): string[] {
  return Object.values(ENCOURAGEMENT).flatMap((byKind) =>
    Object.values(byKind).flat(),
  );
}
