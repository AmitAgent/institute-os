import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn, tenants } from "./tenancy";

/**
 * AI Institute Assistant (Phase 48, ADR-0056). Kept apart from CarryON: its own budget and its own usage log. The log
 * holds counts, cost and the names of the tools used, never the question or the answer.
 */
export const ASSISTANT_TOOL_NAMES = [
  "attendanceSummary",
  "absentStudents",
  "pendingFees",
  "collections",
  "examResults",
  "pendingApprovals",
  "overdueTasks",
  "proposeAbsenceAlert",
  "proposeTask",
] as const;
export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export const ASSISTANT_USAGE_STATUSES = [
  "reserved",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type AssistantUsageStatus = (typeof ASSISTANT_USAGE_STATUSES)[number];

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
    createdAt: createdAtColumn(),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
  },
  (t) => [
    index("assistant_usage_month_idx").on(t.tenantId, t.createdAt),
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
