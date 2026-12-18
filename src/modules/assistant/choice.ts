import { z } from "zod";
import type { AssistantToolName } from "@/lib/db/schema/assistant";

/**
 * What the model may answer (Phase 48, ADR-0056): ONE JSON object naming one fixed tool and its arguments, nothing
 * else. Every object is strict (no extra keys) and every value is bounded; anything that does not fit is treated as
 * "I can't help with that". The model never writes SQL, ids or an answer; the server does the rest.
 */
const day = z.union([z.literal("today"), z.literal("yesterday"), z.iso.date()]);
const groupName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N} .\-–/]+$/u);
const examName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N} .\-–/()]+$/u);
const none = z.strictObject({});

export const choiceSchema = z.discriminatedUnion("tool", [
  z.strictObject({
    tool: z.literal("attendanceSummary"),
    args: z.strictObject({ day: day.optional() }).default({}),
  }),
  z.strictObject({
    tool: z.literal("absentStudents"),
    args: z
      .strictObject({ day: day.optional(), group: groupName.optional() })
      .default({}),
  }),
  z.strictObject({ tool: z.literal("pendingFees"), args: none.default({}) }),
  z.strictObject({
    tool: z.literal("collections"),
    args: z.strictObject({
      period: z.enum([
        "today",
        "yesterday",
        "this_week",
        "this_month",
        "last_month",
      ]),
    }),
  }),
  z.strictObject({
    tool: z.literal("examResults"),
    args: z.strictObject({ exam: examName.optional() }).default({}),
  }),
  z.strictObject({
    tool: z.literal("pendingApprovals"),
    args: none.default({}),
  }),
  z.strictObject({ tool: z.literal("overdueTasks"), args: none.default({}) }),
  z.strictObject({
    tool: z.literal("proposeAbsenceAlert"),
    args: z.strictObject({ group: groupName, day: day.optional() }),
  }),
  z.strictObject({
    tool: z.literal("proposeTask"),
    args: z.strictObject({
      title: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .regex(/^[^<>{}\n\r]+$/),
      dueOn: z.iso.date().optional(),
    }),
  }),
  z.strictObject({ tool: z.literal("none") }),
]);

export type Choice = z.infer<typeof choiceSchema>;
export type ToolChoice = Exclude<Choice, { tool: "none" }>;

/**
 * The model's text as a choice, or null. Accepts the JSON alone or inside one ```json fence; never more than one
 * object, never prose around it.
 */
export function parseChoice(text: string): Choice | null {
  if (text.length > 2000) return null;
  let body = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(body);
  if (fence) body = fence[1]!.trim();
  if (!body.startsWith("{") || !body.endsWith("}")) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = choiceSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function toolNamesOf(choice: Choice | null): AssistantToolName[] {
  return choice && choice.tool !== "none" ? [choice.tool] : [];
}
