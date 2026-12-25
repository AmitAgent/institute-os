import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn, tenants } from "./tenancy";

/**
 * AI Institute Assistant (Phase 48, ADR-0056; Sir's personal assistant, Phase 52, ADR-0060). Kept apart from CarryON:
 * its own budget and its own usage log. The log holds counts, cost and the names of the tools used, never the question
 * or the answer.
 */
export const ASSISTANT_TOOL_NAMES = [
  // Phase 48
  "attendanceSummary",
  "absentStudents",
  "pendingFees",
  "collections",
  "examResults",
  "pendingApprovals",
  "overdueTasks",
  "proposeAbsenceAlert",
  "proposeTask",
  // Phase 52: open, explain, suggest, report, prepare
  "openScreen",
  "explainFeature",
  "suggestSettings",
  "whatCanYouDo",
  "runReport",
  "prepareAction",
  // Students and families
  "studentProfile",
  "guardianContact",
  "studentStrength",
  "newAdmissions",
  "batchRoster",
  "batchSeats",
  // Admissions
  "enquiryList",
  "dueFollowups",
  "applicationsPending",
  "admissionsFunnel",
  // Fees and money
  "studentFees",
  "feeDefaulters",
  "collectionsByMethod",
  "outstandingByBranchProgram",
  "concessionsActive",
  "refundsPending",
  "expenses",
  "cashbookToday",
  "moneyInOut",
  "onlinePayments",
  // Attendance
  "studentAttendance",
  "lowAttendance",
  "missingRegisters",
  "groupAttendanceTrend",
  // Exams and results
  "studentResult",
  "studentTrend",
  "toppers",
  "marksPending",
  "resultsUnpublished",
  "reportCardsPending",
  // Staff
  "staffToday",
  "staffContact",
  "leaveBalance",
  "coverToday",
  "teacherOf",
  // Timetable and teaching
  "timetableToday",
  "syllabusProgress",
  // Phase 59: lesson records
  "lessonsToday",
  "coverageSummary",
  // Phase 63: understanding evidence
  "conceptInsights",
  "studentConcepts",
  // Parents and communication
  "openRequests",
  "familyHistory",
  "noticesRecent",
  "messageFailures",
  // Owner summary
  "todaySummary",
  "monthSummary",
] as const;
export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export const ASSISTANT_USAGE_STATUSES = [
  "reserved",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type AssistantUsageStatus = (typeof ASSISTANT_USAGE_STATUSES)[number];

/**
 * The teacher and student assistants (Phase 91, ADR-0100). `null` audience on a usage row means the owner's assistant.
 * A question is a `choose` call (which screens to read) and, usually, an `answer` call; only `choose` counts as a question.
 */
export const ROLE_AUDIENCES = ["teacher", "student"] as const;
export type RoleAudience = (typeof ROLE_AUDIENCES)[number];
export type RoleStep = "choose" | "answer";
export const ROLE_DAILY_LIMIT_DEFAULT = 20;
export const ROLE_DAILY_LIMIT_MAX = 200;

/** One row per institute; no row means no budget, so nothing is sent. */
export const assistantBudgets = pgTable(
  "assistant_budgets",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    monthlyLimitMicroUsd: bigint("monthly_limit_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "assistant_budgets_limit_valid",
      sql`${t.monthlyLimitMicroUsd} >= 0 AND ${t.monthlyLimitMicroUsd} <= 1000000000`,
    ),
  ],
);

const toolList = ASSISTANT_TOOL_NAMES.map((n) => `'${n}'`).join(", ");

export const assistantUsage = pgTable(
  "assistant_usage",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").$type<AssistantUsageStatus>().notNull(),
    toolNames: text("tool_names")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reservedMicroUsd: bigint("reserved_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    errorCode: text("error_code"),
    /** Phase 91: which role assistant, which of its two calls, and the screens it read (keys only). */
    audience: text("audience").$type<RoleAudience>(),
    step: text("step").$type<RoleStep>(),
    screenKeys: text("screen_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAtColumn(),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
  },
  (t) => [
    index("assistant_usage_month_idx").on(t.tenantId, t.createdAt),
    index("assistant_usage_role_day_idx")
      .on(t.tenantId, t.userId, t.createdAt)
      .where(sql`step = 'choose'`),
    check(
      "assistant_usage_role_valid",
      sql`(${t.audience} IS NULL) = (${t.step} IS NULL) AND (${t.audience} IS NULL OR ${t.audience} IN ('teacher', 'student')) AND (${t.step} IS NULL OR ${t.step} IN ('choose', 'answer'))`,
    ),
    check(
      "assistant_usage_screens_valid",
      sql`cardinality(${t.screenKeys}) <= 3 AND array_to_string(${t.screenKeys}, ',', '?') ~ '^([a-z0-9-]{1,60}(,[a-z0-9-]{1,60}){0,2})?$' AND (${t.audience} IS NOT NULL OR cardinality(${t.screenKeys}) = 0)`,
    ),
    check(
      "assistant_usage_status_valid",
      sql`${t.status} IN ('reserved', 'succeeded', 'failed', 'blocked')`,
    ),
    check(
      "assistant_usage_labels_valid",
      sql`${t.provider} ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length(${t.model}) BETWEEN 1 AND 100`,
    ),
    check(
      "assistant_usage_tools_valid",
      sql.raw(
        `tool_names <@ ARRAY[${toolList}]::text[] AND cardinality(tool_names) <= 3`,
      ),
    ),
    check(
      "assistant_usage_amounts_valid",
      sql`${t.reservedMicroUsd} >= 0 AND ${t.costMicroUsd} >= 0 AND (${t.inputTokens} IS NULL OR ${t.inputTokens} >= 0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens} >= 0)`,
    ),
    check(
      "assistant_usage_error_valid",
      sql`${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$'`,
    ),
    check(
      "assistant_usage_completion_valid",
      sql`(${t.status} = 'reserved') = (${t.completedAt} IS NULL) AND (${t.status} <> 'blocked' OR ${t.costMicroUsd} = 0)`,
    ),
  ],
);

/**
 * The owner's switches (Phase 52, ADR-0060). No row = every switch off. Audited when changed.
 * - `openDirectly`: “Open” answers go straight to the screen (never for money, results or messages to parents).
 * - `aiSummary`: a short summary written by the model from counts and totals only, marked “AI summary”.
 * - `keepRecent`: keep each member's last 20 questions (text only) for re-asking; they can be cleared.
 * - `collectRequests`: a “request this question” button records unanswered questions for the developer.
 */
export const assistantSettings = pgTable(
  "assistant_settings",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    openDirectly: boolean("open_directly").notNull().default(false),
    aiSummary: boolean("ai_summary").notNull().default(false),
    keepRecent: boolean("keep_recent").notNull().default(false),
    collectRequests: boolean("collect_requests").notNull().default(false),
    /** Phase 91 (ADR-0100): the teacher and student assistants, and questions per person per day. */
    teacherAssistant: boolean("teacher_assistant").notNull().default(false),
    studentAssistant: boolean("student_assistant").notNull().default(false),
    roleDailyLimit: integer("role_daily_limit")
      .notNull()
      .default(ROLE_DAILY_LIMIT_DEFAULT),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "assistant_settings_role_limit_valid",
      sql`${t.roleDailyLimit} BETWEEN 1 AND 200`,
    ),
  ],
);

/**
 * Follow-up memory (Phase 52, ADR-0060): the last student, guardian, group, exam, staff member and period one member
 * asked about in one conversation, for 30 minutes. Server only: the model is told which slots are filled, never what
 * is in them. Keyed by institute, member and conversation, so it never crosses users or institutes.
 */
export const assistantContext = pgTable(
  "assistant_context",
  {
    tenantId: tenantIdColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    conversationId: uuid("conversation_id").notNull(),
    slots: jsonb("slots")
      .notNull()
      .default(sql`'{}'::jsonb`),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }).notNull(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.conversationId] }),
    index("assistant_context_expiry_idx").on(t.expiresAt),
    check(
      "assistant_context_slots_valid",
      sql`jsonb_typeof(${t.slots}) = 'object' AND pg_column_size(${t.slots}) <= 16384`,
    ),
  ],
);

/** A member's last questions (text only), when the owner keeps them (Phase 52). At most 20 per member. */
export const assistantRecentQuestions = pgTable(
  "assistant_recent_questions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    question: text("question").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("assistant_recent_questions_user_idx").on(
      t.tenantId,
      t.userId,
      t.createdAt,
    ),
    check(
      "assistant_recent_questions_text_valid",
      sql`char_length(${t.question}) BETWEEN 1 AND 500`,
    ),
  ],
);

/**
 * Questions no tool could answer, sent with “request this question” when the owner allows it (Phase 52). Text only:
 * who asked is not kept. Read by the developer to plan new tools; the owner can clear them.
 */
export const assistantQuestionRequests = pgTable(
  "assistant_question_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    question: text("question").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("assistant_question_requests_tenant_idx").on(t.tenantId, t.createdAt),
    check(
      "assistant_question_requests_text_valid",
      sql`char_length(${t.question}) BETWEEN 1 AND 500`,
    ),
  ],
);
