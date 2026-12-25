import { z } from "zod";
import {
  ACTIVITY_TYPES,
  QUESTION_TYPES,
  type ActivityType,
  type QuestionType,
} from "@/lib/db/schema/activities";
import { parsePicture, PICTURE_HELP, pictureWords } from "./pictures";

/**
 * Learning activity content (Phase 61, ADR-0066): one schema per activity type, a plain-text authoring format a
 * teacher can type on a phone (it is also the text-only, low-bandwidth rendering), and the student rendering without
 * answers. Pure functions: no database, no network.
 *
 * Authoring format (keys in English, content in any language; `Sources:` belongs to the item above it):
 *
 *     Text: what the activity is about (body, intro, instructions, problem or picture description)
 *     Point: a key point                (explanation)
 *     Step: one step                    (worked example; `Answer:` before any question is the final answer)
 *     Label: a part of the picture      (visual)
 *     Material: paper strips            (offline worksheet)
 *     Q: the question
 *     Type: multiple_choice             (optional; worked out from the rest)
 *     Picture: 3 red apples             (optional, built-in pictures; after Q: for the question, after Option: for it)
 *     Option: one choice                (multiple choice, 2 to 6)
 *     A: the expected answer            (or Rubric: what a good answer contains)
 *     Hint: a nudge
 *     Feedback: what the likely mistake is and what to do next
 */
export { ACTIVITY_TYPES, QUESTION_TYPES };
export type { ActivityType, QuestionType };

export class ActivityInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActivityInputError";
  }
}

const line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !/[<>]/.test(v), "Leave out the characters < and >.");
const sources = z.array(z.number().int().min(1).max(30)).max(10).default([]);

/** “Wrong.” alone is not feedback: name the likely mistake and the next step. */
export function isConstructiveFeedback(text: string): boolean {
  const t = text.trim();
  if (t.length < 15) return false;
  if (t.split(/\s+/).length < 4) return false;
  return !/^(wrong|incorrect|not correct|try again|galat|गलत|फिर से कोशिश करें)[.!\s]*$/i.test(
    t,
  );
}

export const itemSchema = z.object({ text: line(500), sources });
export type ContentItem = z.infer<typeof itemSchema>;

/** Words for built-in pictures (ADR-0098). */
const picture = z
  .string()
  .trim()
  .max(200)
  .refine((v) => !v || parsePicture(v) !== null, {
    message: `We cannot draw that picture. ${PICTURE_HELP}`,
  });

export const questionSchema = z
  .object({
    type: z.enum(QUESTION_TYPES),
    prompt: line(500),
    picture: picture.optional(),
    options: z.array(line(200)).max(6).default([]),
    /** One entry per option, "" for an option without a picture. Left out when no option has one. */
    optionPictures: z.array(picture).max(6).optional(),
    answer: z.string().trim().max(500).default(""),
    rubric: z.string().trim().max(1000).default(""),
    hint: z.string().trim().max(300).default(""),
    feedback: line(500),
    sources,
  })
  .superRefine((q, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (!q.answer && !q.rubric)
      issue(
        `“${q.prompt.slice(0, 40)}”: give the expected answer or a rubric.`,
      );
    if (!isConstructiveFeedback(q.feedback))
      issue(
        `“${q.prompt.slice(0, 40)}”: feedback must name the likely mistake and the next step, not just “wrong”.`,
      );
    if (q.type === "multiple_choice") {
      if (q.options.length < 2)
        issue(
          `“${q.prompt.slice(0, 40)}”: a choice question needs 2 to 6 options.`,
        );
      else if (
        !q.options.some((o) => o.toLowerCase() === q.answer.toLowerCase())
      )
        issue(
          `“${q.prompt.slice(0, 40)}”: the answer must be one of the options.`,
        );
    } else if (q.options.length)
      issue(`“${q.prompt.slice(0, 40)}”: only choice questions have options.`);
    if (q.type === "true_false" && !/^(true|false)$/i.test(q.answer))
      issue(`“${q.prompt.slice(0, 40)}”: the answer is True or False.`);
    if (q.type === "fill_blank" && !q.prompt.includes("___"))
      issue(`“${q.prompt.slice(0, 40)}”: mark the blank with ___.`);
    if (/[<>]/.test(`${q.answer}${q.rubric}${q.hint}`))
      issue("Leave out the characters < and >.");
  });
export type Question = z.infer<typeof questionSchema>;

const text = (max: number, min = 1) => line(max, min);
const guided = questionSchema.refine((q) => q.hint.length > 0, {
  message: "Every guided practice question needs a hint.",
});

export const CONTENT_SCHEMAS = {
  explanation: z.object({
    text: text(4000),
    points: z.array(itemSchema).max(8).default([]),
  }),
  worked_example: z.object({
    text: text(1000),
    steps: z.array(itemSchema).min(1, "Add at least one step.").max(12),
    answer: line(500),
  }),
  guided_practice: z.object({
    text: text(1000, 0).default(""),
    questions: z.array(guided).min(1, "Add at least one question.").max(10),
  }),
  question_set: z.object({
    text: text(1000, 0).default(""),
    questions: z
      .array(questionSchema)
      .min(1, "Add at least one question.")
      .max(20),
  }),
  visual: z.object({
    text: text(2000),
    labels: z.array(itemSchema).max(12).default([]),
  }),
  offline_worksheet: z.object({
    text: text(1000),
    materials: z.array(line(150)).max(8).default([]),
    questions: z
      .array(questionSchema)
      .min(1, "Add at least one question.")
      .max(20),
  }),
} as const;

export type ActivityContent = {
  text: string;
  points?: ContentItem[];
  steps?: ContentItem[];
  answer?: string;
  labels?: ContentItem[];
  materials?: string[];
  questions?: Question[];
};

/** Validates content for a type; throws ActivityInputError with the first problem in plain words. */
export function validateContent(
  type: ActivityType,
  raw: unknown,
): ActivityContent {
  const result = CONTENT_SCHEMAS[type].safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new ActivityInputError(
      issue.code === "custom" || issue.message.length > 25
        ? issue.message
        : `Check “${issue.path.join(" ")}”: ${issue.message}`,
    );
  }
  return result.data as ActivityContent;
}

export const questionTypesOf = (content: ActivityContent): QuestionType[] => [
  ...new Set((content.questions ?? []).map((q) => q.type)),
];

function inferType(q: {
  options: string[];
  answer: string;
  prompt: string;
}): QuestionType {
  if (q.options.length) return "multiple_choice";
  if (/^(true|false)$/i.test(q.answer)) return "true_false";
  if (q.prompt.includes("___")) return "fill_blank";
  return "short_answer";
}

const KEYS = [
  "text",
  "point",
  "step",
  "label",
  "material",
  "q",
  "type",
  "option",
  "picture",
  "a",
  "answer",
  "rubric",
  "hint",
  "feedback",
  "sources",
] as const;
type Key = (typeof KEYS)[number];

/** Reads the plain-text authoring format into content for `type`, then validates it. */
export function parseActivityText(
  type: ActivityType,
  input: string,
): ActivityContent {
  if (input.length > 20000)
    throw new ActivityInputError("Keep the activity to 20,000 characters.");
  const content: {
    text: string[];
    points: ContentItem[];
    steps: ContentItem[];
    labels: ContentItem[];
    materials: string[];
    answer: string;
    questions: Record<string, unknown>[];
  } = {
    text: [],
    points: [],
    steps: [],
    labels: [],
    materials: [],
    answer: "",
    questions: [],
  };
  let question: Record<string, unknown> | null = null;
  let last: { sources: number[] } | null = null;
  let lastKey: Key | null = null;
  const finish = () => {
    if (!question) return;
    const q = question as {
      type?: string;
      options: string[];
      answer: string;
      prompt: string;
    };
    q.type = q.type || inferType(q);
    const pictures = question.optionPictures as string[] | undefined;
    if (pictures)
      question.optionPictures = q.options.map((_, i) => pictures[i] ?? "");
    content.questions.push(question);
    question = null;
  };
  for (const raw of input.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const match = /^([A-Za-z]+)\s*:\s*(.*)$/.exec(trimmed);
    const key =
      match && (KEYS as readonly string[]).includes(match[1]!.toLowerCase())
        ? (match[1]!.toLowerCase() as Key)
        : null;
    const value = key ? match![2]!.trim() : trimmed;
    if (!key) {
      // A line without a key continues the previous text-like field.
      if (
        question &&
        lastKey &&
        ["q", "a", "answer", "rubric", "hint", "feedback"].includes(lastKey)
      ) {
        const field =
          lastKey === "q" ? "prompt" : lastKey === "a" ? "answer" : lastKey;
        question[field] = `${String(question[field] ?? "")} ${value}`.trim();
      } else if (!question && (lastKey === null || lastKey === "text"))
        content.text.push(value);
      else
        throw new ActivityInputError(
          `Start this line with a key such as Q:, A: or Point: — “${value.slice(0, 40)}”.`,
        );
      continue;
    }
    lastKey = key;
    switch (key) {
      case "text":
        if (question)
          throw new ActivityInputError("Put Text: before the first question.");
        content.text.push(value);
        break;
      case "point":
      case "step":
      case "label": {
        if (question) finish();
        const item = { text: value, sources: [] as number[] };
        content[
          key === "point" ? "points" : key === "step" ? "steps" : "labels"
        ].push(item);
        last = item;
        break;
      }
      case "material":
        if (question) finish();
        content.materials.push(value);
        last = null;
        break;
      case "q":
        finish();
        question = {
          prompt: value,
          options: [],
          answer: "",
          rubric: "",
          hint: "",
          feedback: "",
          sources: [],
        };
        last = question as { sources: number[] };
        break;
      case "sources": {
        const numbers = value
          .split(/[,\s]+/)
          .filter(Boolean)
          .map(Number);
        if (!last || numbers.some((n) => !Number.isInteger(n) || n < 1))
          throw new ActivityInputError(
            "Sources: lists numbers, after the item they belong to.",
          );
        last.sources = numbers;
        break;
      }
      default: {
        if (!question) {
          if (key === "answer" || key === "a") {
            content.answer = value;
            break;
          }
          throw new ActivityInputError(
            `Start a question with Q: before “${match![1]}:”.`,
          );
        }
        if (key === "option") (question.options as string[]).push(value);
        else if (key === "picture") {
          const count = (question.options as string[]).length;
          if (!count) question.picture = value;
          else {
            const pictures = (question.optionPictures as string[]) ?? [];
            question.optionPictures = Array.from({ length: count }, (_, i) =>
              i === count - 1 ? value : (pictures[i] ?? ""),
            );
          }
        } else if (key === "type")
          question.type = value.toLowerCase().replace(/[\s-]+/g, "_");
        else question[key === "a" ? "answer" : key] = value;
      }
    }
  }
  finish();
  const base = { text: content.text.join("\n") };
  const shaped: Record<ActivityType, unknown> = {
    explanation: { ...base, points: content.points },
    worked_example: { ...base, steps: content.steps, answer: content.answer },
    guided_practice: { ...base, questions: content.questions },
    question_set: { ...base, questions: content.questions },
    visual: { ...base, labels: content.labels },
    offline_worksheet: {
      ...base,
      materials: content.materials,
      questions: content.questions,
    },
  };
  const unused =
    (type !== "explanation" && content.points.length) ||
    (type !== "worked_example" && (content.steps.length || content.answer)) ||
    (type !== "visual" && content.labels.length) ||
    (type !== "offline_worksheet" && content.materials.length) ||
    (["explanation", "worked_example", "visual"].includes(type) &&
      content.questions.length);
  if (unused)
    throw new ActivityInputError(
      "This activity type does not use some of those lines (for example Q: in an explanation). See the help for each type.",
    );
  return validateContent(type, shaped[type]);
}

/**
 * The plain-text rendering. With `answers` (a teacher's copy) it is the authoring format exactly, so editing is
 * lossless; without, it is what a student sees: questions, options and hints, no answers, feedback or sources.
 */
export function activityText(
  type: ActivityType,
  content: ActivityContent,
  options: { answers: boolean },
): string {
  const out: string[] = [];
  const src = (s: number[]) =>
    options.answers && s.length ? [`Sources: ${s.join(", ")}`] : [];
  if (content.text)
    out.push(...content.text.split("\n").map((t) => `Text: ${t}`));
  for (const p of content.points ?? [])
    out.push(`Point: ${p.text}`, ...src(p.sources));
  for (const s of content.steps ?? [])
    out.push(`Step: ${s.text}`, ...src(s.sources));
  if (type === "worked_example" && content.answer)
    out.push(`Answer: ${content.answer}`);
  for (const l of content.labels ?? [])
    out.push(`Label: ${l.text}`, ...src(l.sources));
  for (const m of content.materials ?? []) out.push(`Material: ${m}`);
  // Without answers, "3 apples" would give away "How many apples?".
  const pictureText = (spec: string) =>
    options.answers ? spec : pictureWords(spec);
  for (const q of content.questions ?? []) {
    out.push("");
    out.push(`Q: ${q.prompt}`);
    if (q.picture) out.push(`Picture: ${pictureText(q.picture)}`);
    if (options.answers) out.push(`Type: ${q.type}`);
    q.options.forEach((o, i) => {
      out.push(`Option: ${o}`);
      const picture = q.optionPictures?.[i];
      if (picture) out.push(`Picture: ${pictureText(picture)}`);
    });
    if (q.hint) out.push(`Hint: ${q.hint}`);
    if (options.answers) {
      if (q.answer) out.push(`A: ${q.answer}`);
      if (q.rubric) out.push(`Rubric: ${q.rubric}`);
      out.push(`Feedback: ${q.feedback}`);
      out.push(...src(q.sources));
    }
  }
  return out.join("\n").trim();
}

/** The student's view of the content: the same data without answers, rubrics, feedback or sources. */
export function studentContent(content: ActivityContent): ActivityContent {
  return {
    text: content.text,
    points: content.points?.map((p) => ({ text: p.text, sources: [] })),
    steps: content.steps?.map((s) => ({ text: s.text, sources: [] })),
    answer: content.answer,
    labels: content.labels?.map((l) => ({ text: l.text, sources: [] })),
    materials: content.materials,
    questions: content.questions?.map((q) => ({
      ...q,
      answer: "",
      rubric: "",
      feedback: "",
      sources: [],
    })),
  };
}

/** Every number an item cites must name one of the `count` inputs; drops items that cite nothing valid. */
export function keepTraceable(
  content: ActivityContent,
  count: number,
): { content: ActivityContent; dropped: number } {
  let dropped = 0;
  const ok = (s: number[]) =>
    s.length > 0 && s.every((n) => n >= 1 && n <= count);
  const keep = <T extends { sources: number[] }>(list: T[] | undefined) =>
    list?.filter((i) => (ok(i.sources) ? true : ((dropped += 1), false)));
  return {
    content: {
      ...content,
      points: keep(content.points),
      steps: keep(content.steps),
      labels: keep(content.labels),
      questions: keep(content.questions),
    },
    dropped,
  };
}
