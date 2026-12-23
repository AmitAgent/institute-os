import { z } from "zod";
import type { AssistantToolName } from "@/lib/db/schema/assistant";
import { SCREEN_KEYS, type HelpTopic } from "./screens";

/**
 * What the model may answer (Phase 48 ADR-0056, Phase 52 ADR-0060): ONE JSON object, either one call
 * `{"tool":…,"args":{…}}` or `{"calls":[…]}` with at most three calls run in order. Every object is strict (no extra
 * keys) and every value is bounded; anything that does not fit is "I can't help with that". The model never writes
 * SQL, ids or an answer. It names people and groups as Sir said them, or `"current"` (the record on Sir's screen) or
 * `"previous"` (the one asked about before); the server holds what those mean.
 */
export const MAX_CALLS = 3;

const day = z.union([z.literal("today"), z.literal("yesterday"), z.iso.date()]);

export const PERIODS = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_30_days",
  "this_year",
  "previous",
] as const;
export type PeriodWord = (typeof PERIODS)[number];
/** A named period, a month (YYYY-MM), a day (YYYY-MM-DD), or "previous" (the period asked about before). */
const period = z.union([
  z.enum(PERIODS),
  z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  z.iso.date(),
]);

const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[\p{L}\p{M}\p{N} .'\-–/()]+$/u);
const groupName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{M}\p{N} .\-–/]+$/u);
const examName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M}\p{N} .\-–/()]+$/u);
/** A person as Sir said it: a name, an admission number, or a phone number; or current / previous. */
const person = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M}\p{N} .'\-–/+()]+$/u);
const freeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^<>{}\n\r`]+$/);
const none = z.strictObject({});
const count = (max: number) => z.number().int().min(1).max(max);

export const HELP_TOPICS = [
  "dashboard",
  "command-centre",
  "reports",
  "assistant",
  "enquiries",
  "applications",
  "branches-programs",
  "school-structure",
  "coaching-structure",
  "public-site",
  "students",
  "guardians",
  "staff",
  "leave",
  "staff-attendance",
  "attendance",
  "exams-setup",
  "marks",
  "results-publishing",
  "result-messages",
  "report-cards",
  "exam-analysis",
  "notices",
  "homework",
  "timetable",
  "syllabus",
  "fee-structures",
  "invoices",
  "payments",
  "fee-accounts",
  "fee-reports",
  "refunds",
  "expenses-cashbook",
  "online-payments",
  "tasks",
  "approvals",
  "messages-settings",
  "message-history",
  "requests",
  "meetings",
  "carryon",
  "youtube",
  "live-classes",
  "content-projects",
  "autopilot",
  "access",
  "maintenance",
  "features",
  "lessons",
  "concepts",
  "activities",
  "practice",
  "insights",
  "interventions",
  "impact",
  "onboarding",
  "costs",
  "support",
  "library",
  "learning-history",
  "growth",
  "support-paths",
  "student-experience",
  "parent-updates",
  "early-warning",
  "certificates",
  "inventory",
  "repairs",
  "gate",
  "security",
] as const satisfies readonly HelpTopic[];

export const REPORT_KEYS = [
  "ownerDaily",
  "ownerMonthly",
  "collections",
  "outstanding",
  "defaulters",
  "expenses",
  "cashbook",
  "attendance",
  "admissionsFunnel",
  "resultsAnalysis",
  "staffAttendance",
  "leave",
  "onlinePayments",
  "messageDelivery",
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export const ACTION_KEYS = [
  "liveClass",
  "task",
  "enquiryFollowup",
  "noticeDraft",
  "replyRequest",
  "absenceMessage",
  "feeReminder",
  "recordPayment",
  "leave",
  "substitute",
  "addToBatch",
  "timetableSlot",
  "createExam",
  "publishResults",
] as const;
export type ActionKey = (typeof ACTION_KEYS)[number];

const screenKey = z.enum(SCREEN_KEYS as [string, ...string[]]);

const call = <T extends AssistantToolName, S extends z.ZodType>(
  tool: T,
  args: S,
) => z.strictObject({ tool: z.literal(tool), args });
const opt = <S extends z.ZodRawShape>(shape: S) =>
  z.strictObject(shape).default({} as never);

export const callSchema = z.discriminatedUnion("tool", [
  // Phase 48
  call("attendanceSummary", opt({ day: day.optional() })),
  call(
    "absentStudents",
    opt({ day: day.optional(), group: groupName.optional() }),
  ),
  call("pendingFees", none.default({})),
  call(
    "collections",
    z.strictObject({
      period: z.enum([
        "today",
        "yesterday",
        "this_week",
        "this_month",
        "last_month",
      ]),
    }),
  ),
  call("examResults", opt({ exam: examName.optional() })),
  call("pendingApprovals", none.default({})),
  call("overdueTasks", none.default({})),
  call(
    "proposeAbsenceAlert",
    z.strictObject({ group: groupName, day: day.optional() }),
  ),
  call(
    "proposeTask",
    z.strictObject({
      title: freeText(200),
      dueOn: z.iso.date().optional(),
    }),
  ),
  // Open, explain, suggest, report, prepare
  call(
    "openScreen",
    z.strictObject({
      screen: z.union([screenKey, z.literal("current")]),
      period: period.optional(),
      branch: words(60).optional(),
      group: groupName.optional(),
      student: person.optional(),
      guardian: person.optional(),
      staff: person.optional(),
      exam: examName.optional(),
    }),
  ),
  call(
    "explainFeature",
    opt({
      topic: z.enum(HELP_TOPICS).optional(),
      screen: z.union([screenKey, z.literal("current")]).optional(),
    }),
  ),
  call("suggestSettings", none.default({})),
  call("whatCanYouDo", none.default({})),
  call(
    "runReport",
    z.strictObject({
      report: z.enum(REPORT_KEYS),
      period: period.optional(),
      branch: words(60).optional(),
      group: groupName.optional(),
      exam: examName.optional(),
    }),
  ),
  call(
    "prepareAction",
    z.strictObject({
      action: z.enum(ACTION_KEYS),
      title: freeText(200).optional(),
      text: freeText(500).optional(),
      group: groupName.optional(),
      subject: words(80).optional(),
      student: person.optional(),
      guardian: person.optional(),
      staff: person.optional(),
      exam: examName.optional(),
      date: day.optional(),
      time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      amount: z.number().positive().max(10_000_000).optional(),
    }),
  ),
  // Students and families
  call("studentProfile", z.strictObject({ student: person })),
  call(
    "guardianContact",
    opt({ student: person.optional(), guardian: person.optional() }),
  ),
  call(
    "studentStrength",
    opt({ by: z.enum(["branch", "program", "group"]).optional() }),
  ),
  call("newAdmissions", opt({ period: period.optional() })),
  call("batchRoster", z.strictObject({ group: groupName })),
  call("batchSeats", opt({ group: groupName.optional() })),
  // Admissions
  call(
    "enquiryList",
    opt({
      status: z.enum(["new", "contacted", "closed", "open"]).optional(),
      period: period.optional(),
    }),
  ),
  call("dueFollowups", opt({ overdueOnly: z.boolean().optional() })),
  call("applicationsPending", none.default({})),
  call("admissionsFunnel", opt({ period: period.optional() })),
  // Fees and money
  call("studentFees", z.strictObject({ student: person })),
  call(
    "feeDefaulters",
    opt({
      group: groupName.optional(),
      branch: words(60).optional(),
      limit: count(50).optional(),
      sort: z.enum(["amount", "days"]).optional(),
    }),
  ),
  call("collectionsByMethod", opt({ period: period.optional() })),
  call("outstandingByBranchProgram", none.default({})),
  call("concessionsActive", none.default({})),
  call("refundsPending", none.default({})),
  call("expenses", opt({ period: period.optional() })),
  call("cashbookToday", opt({ day: day.optional() })),
  call("moneyInOut", opt({ period: period.optional() })),
  call("onlinePayments", opt({ period: period.optional() })),
  // Attendance
  call(
    "studentAttendance",
    z.strictObject({ student: person, period: period.optional() }),
  ),
  call(
    "lowAttendance",
    opt({
      below: count(100).optional(),
      days: count(90).optional(),
      group: groupName.optional(),
    }),
  ),
  call("missingRegisters", opt({ day: day.optional() })),
  call("groupAttendanceTrend", z.strictObject({ group: groupName })),
  // Exams and results
  call(
    "studentResult",
    z.strictObject({ student: person, exam: examName.optional() }),
  ),
  call("studentTrend", z.strictObject({ student: person })),
  call(
    "toppers",
    opt({
      exam: examName.optional(),
      group: groupName.optional(),
      limit: count(20).optional(),
    }),
  ),
  call("marksPending", none.default({})),
  call("resultsUnpublished", none.default({})),
  call("reportCardsPending", opt({ exam: examName.optional() })),
  // Staff
  call("staffToday", opt({ day: day.optional() })),
  call("staffContact", z.strictObject({ staff: person })),
  call("leaveBalance", opt({ staff: person.optional() })),
  call("coverToday", opt({ day: day.optional() })),
  call(
    "teacherOf",
    opt({ group: groupName.optional(), subject: words(80).optional() }),
  ),
  // Timetable and teaching
  call(
    "timetableToday",
    opt({
      group: groupName.optional(),
      staff: person.optional(),
      day: day.optional(),
    }),
  ),
  call(
    "syllabusProgress",
    z.strictObject({ group: groupName, subject: words(80).optional() }),
  ),
  // Phase 59: lesson records
  call("lessonsToday", opt({ day: day.optional() })),
  call(
    "coverageSummary",
    z.strictObject({ group: groupName, subject: words(80).optional() }),
  ),
  // Phase 63: understanding evidence
  call("conceptInsights", z.strictObject({ group: groupName })),
  call("studentConcepts", z.strictObject({ student: person })),
  // Parents and communication
  call(
    "openRequests",
    opt({ kind: z.enum(["complaint", "query", "meeting"]).optional() }),
  ),
  call(
    "familyHistory",
    opt({ student: person.optional(), guardian: person.optional() }),
  ),
  call("noticesRecent", none.default({})),
  call("messageFailures", none.default({})),
  // Owner summary
  call("todaySummary", none.default({})),
  call("monthSummary", opt({ period: period.optional() })),
]);

export type ToolCall = z.infer<typeof callSchema>;
export type ToolChoice = ToolCall;
export type CallOf<T extends AssistantToolName> = Extract<
  ToolCall,
  { tool: T }
>;

const noneSchema = z.strictObject({ tool: z.literal("none") });
const listSchema = z.strictObject({
  calls: z.array(callSchema).min(1).max(MAX_CALLS),
});

export type Choice = { tool: "none" } | { calls: ToolCall[] };

/**
 * The model's text as a choice, or null. Accepts the JSON alone or inside one ```json fence; never more than one
 * object, never prose around it. A single call is the same as a list of one.
 */
export function parseChoice(text: string): Choice | null {
  if (text.length > 4000) return null;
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
  const n = noneSchema.safeParse(raw);
  if (n.success) return n.data;
  const one = callSchema.safeParse(raw);
  if (one.success) return { calls: [one.data] };
  const list = listSchema.safeParse(raw);
  return list.success ? { calls: list.data.calls } : null;
}

export function toolNamesOf(choice: Choice | null): AssistantToolName[] {
  return choice && "calls" in choice ? choice.calls.map((c) => c.tool) : [];
}
