import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { aiUsageLogs, carryonWorkspaces } from "./carryon";
import { carryonContentProjects } from "./carryon-content";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * The weekly AutoPilot (Phase 38, ADR-0045, README §26). Off by default; approval-first: a run prepares a topic, a
 * script, a content project with AI metadata and a thumbnail brief, then waits for the owner. Nothing is uploaded or
 * published by AutoPilot; there is no auto-publish mode. Its own settings and budget caps, separate from the
 * institute's CarryON settings.
 */
export const AUTOPILOT_FORMATS = ["short", "long_form", "ai_selected"] as const;
export type AutopilotFormat = (typeof AUTOPILOT_FORMATS)[number];
export const AUTOPILOT_RUN_STATES = [
  "running",
  "ready_for_approval",
  "approved",
  "failed",
  "skipped",
  "cancelled",
] as const;
export type AutopilotRunState = (typeof AUTOPILOT_RUN_STATES)[number];
export const AUTOPILOT_STAGES = [
  "topic",
  "script",
  "project",
  "metadata",
  "thumbnail",
  "done",
] as const;
export type AutopilotStage = (typeof AUTOPILOT_STAGES)[number];

export const carryonAutopilotSettings = pgTable(
  "carryon_autopilot_settings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    /** The owner whose permissions runs act with; read again at every stage, so revoking them stops the runs. */
    actingUserId: uuid("acting_user_id").references(() => users.id),
    /** ISO weekday the video should be ready for: 1 Monday to 7 Sunday. */
    weekday: smallint("weekday").notNull().default(5),
    publishTime: text("publish_time").notNull().default("17:00"),
    format: text("format").$type<AutopilotFormat>().notNull().default("short"),
    language: text("language").$type<"en" | "hi">().notNull().default("en"),
    topicCategories: text("topic_categories")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    audience: text("audience").notNull().default(""),
    visibility: text("visibility")
      .$type<"private" | "unlisted">()
      .notNull()
      .default("private"),
    /** Only human approval exists. Auto-publishing is not built (README §26.6: only after quality is shown). */
    approvalMode: text("approval_mode")
      .$type<"human_approval">()
      .notNull()
      .default("human_approval"),
    runBudgetMicroUsd: bigint("run_budget_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    monthBudgetMicroUsd: bigint("month_budget_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    /** Cap for paid production stages (voice, video). None exists yet; kept so a future stage has a limit to obey. */
    productionCapMicroUsd: bigint("production_cap_micro_usd", {
      mode: "number",
    })
      .notNull()
      .default(0),
    pauseFrom: date("pause_from"),
    pauseUntil: date("pause_until"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_autopilot_settings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_autopilot_settings_workspace_key").on(
      t.tenantId,
      t.workspaceId,
    ),
    foreignKey({
      name: "carryon_autopilot_settings_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    check(
      "carryon_autopilot_settings_values_valid",
      sql`${t.weekday} BETWEEN 1 AND 7
        AND ${t.publishTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND ${t.format} IN ('short', 'long_form', 'ai_selected')
        AND ${t.language} IN ('en', 'hi')
        AND cardinality(${t.topicCategories}) <= 8
        AND char_length(${t.audience}) <= 300
        AND ${t.visibility} IN ('private', 'unlisted')
        AND ${t.approvalMode} = 'human_approval'
        AND ${t.runBudgetMicroUsd} BETWEEN 0 AND 20000000
        AND ${t.monthBudgetMicroUsd} BETWEEN 0 AND 100000000
        AND ${t.productionCapMicroUsd} BETWEEN 0 AND 100000000
        AND (${t.pauseFrom} IS NULL) = (${t.pauseUntil} IS NULL)
        AND (${t.pauseUntil} IS NULL OR ${t.pauseUntil} >= ${t.pauseFrom})`,
    ),
    check(
      "carryon_autopilot_settings_enabled_valid",
      sql`NOT ${t.enabled} OR (${t.actingUserId} IS NOT NULL
        AND ${t.runBudgetMicroUsd} > 0
        AND ${t.monthBudgetMicroUsd} >= ${t.runBudgetMicroUsd}
        AND cardinality(${t.topicCategories}) >= 1)`,
    ),
  ],
);

export const carryonAutopilotRuns = pgTable(
  "carryon_autopilot_runs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    workspaceId: uuid("workspace_id").notNull(),
    /** ISO week in the institute's time zone, e.g. 2026-W51. One run per workspace and week. */
    week: text("week").notNull(),
    state: text("state")
      .$type<AutopilotRunState>()
      .notNull()
      .default("running"),
    stage: text("stage").$type<AutopilotStage>().notNull().default("topic"),
    contentType: text("content_type").$type<"short" | "long_form">(),
    language: text("language").$type<"en" | "hi">().notNull(),
    topic: text("topic"),
    category: text("category"),
    script: text("script"),
    projectId: uuid("project_id"),
    plannedFor: timestamptz("planned_for").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamptz("next_attempt_at").notNull().defaultNow(),
    leaseUntil: timestamptz("lease_until"),
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    errorCode: text("error_code"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("carryon_autopilot_runs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("carryon_autopilot_runs_week_key").on(
      t.tenantId,
      t.workspaceId,
      t.week,
    ),
    index("carryon_autopilot_runs_due_idx")
      .on(t.nextAttemptAt)
      .where(sql`${t.state} = 'running'`),
    foreignKey({
      name: "carryon_autopilot_runs_workspace_fk",
      columns: [t.tenantId, t.workspaceId],
      foreignColumns: [carryonWorkspaces.tenantId, carryonWorkspaces.id],
    }),
    foreignKey({
      name: "carryon_autopilot_runs_project_fk",
      columns: [t.tenantId, t.projectId],
      foreignColumns: [
        carryonContentProjects.tenantId,
        carryonContentProjects.id,
      ],
    }),
    check(
      "carryon_autopilot_runs_values_valid",
      sql`${t.week} ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$'
        AND ${t.state} IN ('running', 'ready_for_approval', 'approved', 'failed', 'skipped', 'cancelled')
        AND ${t.stage} IN ('topic', 'script', 'project', 'metadata', 'thumbnail', 'done')
        AND (${t.contentType} IS NULL OR ${t.contentType} IN ('short', 'long_form'))
        AND ${t.language} IN ('en', 'hi')
        AND (${t.topic} IS NULL OR char_length(${t.topic}) BETWEEN 1 AND 200)
        AND (${t.script} IS NULL OR char_length(${t.script}) BETWEEN 1 AND 20000)
        AND ${t.attempts} BETWEEN 0 AND 10
        AND ${t.costMicroUsd} >= 0
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')
        AND (${t.state} NOT IN ('ready_for_approval', 'approved') OR (${t.stage} = 'done' AND ${t.projectId} IS NOT NULL))
        AND ((${t.state} IN ('approved', 'skipped')) <= (${t.decidedAt} IS NOT NULL))
        AND (${t.state} <> 'failed' OR ${t.errorCode} IS NOT NULL)`,
    ),
  ],
);

/** One row per stage attempt: what was done, what it cost, why it failed. Never changed or deleted. */
export const carryonAutopilotStages = pgTable(
  "carryon_autopilot_stages",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    runId: uuid("run_id").notNull(),
    stage: text("stage").$type<AutopilotStage>().notNull(),
    attempt: integer("attempt").notNull(),
    outcome: text("outcome").$type<"succeeded" | "failed">().notNull(),
    usageId: uuid("usage_id").references(() => aiUsageLogs.id),
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    errorCode: text("error_code"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("carryon_autopilot_stages_run_idx").on(t.tenantId, t.runId),
    foreignKey({
      name: "carryon_autopilot_stages_run_fk",
      columns: [t.tenantId, t.runId],
      foreignColumns: [carryonAutopilotRuns.tenantId, carryonAutopilotRuns.id],
    }),
    check(
      "carryon_autopilot_stages_values_valid",
      sql`${t.stage} IN ('topic', 'script', 'project', 'metadata', 'thumbnail')
        AND ${t.outcome} IN ('succeeded', 'failed')
        AND ${t.attempt} BETWEEN 1 AND 10
        AND ${t.costMicroUsd} >= 0
        AND (${t.outcome} = 'succeeded') = (${t.errorCode} IS NULL)
        AND (${t.errorCode} IS NULL OR ${t.errorCode} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);
