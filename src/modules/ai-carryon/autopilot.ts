import "server-only";
import { and, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  AUTOPILOT_FORMATS,
  carryonAutopilotRuns,
  carryonAutopilotSettings,
  carryonAutopilotStages,
  type AutopilotRunState,
  type AutopilotStage,
} from "@/lib/db/schema/carryon-autopilot";
import { carryonWorkspaces } from "@/lib/db/schema/carryon";
import { carryonContentProjects } from "@/lib/db/schema/carryon-content";
import { tenantSettings } from "@/lib/db/schema/tenancy";
import {
  costMicroUsd,
  worstCaseMicroUsd,
  type TextProvider,
} from "@/integrations/ai-providers";
import { textProviderFor } from "@/modules/service-accounts/providers";
import { writeAuditLog } from "@/modules/audit";
import { loadAccessContext } from "@/modules/identity-access/access";
import {
  assertCanAcrossAllBranches,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import {
  AUTOPILOT_CATEGORIES,
  cleanScript,
  isPaused,
  isoWeekOf,
  pickTopic,
  plannedFor,
  scriptRequest,
  topicKey,
  topicRequest,
  type AutopilotCategory,
} from "./autopilot-rules";
import { createProject, generateMetadata } from "./content";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import { generateThumbnailBrief } from "./thumbnails";
import { loadWorkspace } from "./workspace";

/**
 * The weekly AutoPilot (Phase 38, ADR-0045, README §26). Off by default and approval-first: the scheduler makes at
 * most one run per workspace and ISO week; a run goes topic → script → project → metadata → thumbnail brief and stops
 * at ready_for_approval. It never uploads or publishes. The owner approves (after approving the project's metadata),
 * records the video, and uploads it through Phase 32, which refuses an AutoPilot project whose run is not approved.
 *
 * Hard stops: each AI call is checked against the run's cap and the AutoPilot month cap before it is sent, using its
 * worst-case cost (and the workspace budget of ADR-0037 still applies on top). Runs act as the owner who switched
 * AutoPilot on, with that person's permissions read again at every stage.
 */
const usd = (label: string, max: number) =>
  z
    .string()
    .trim()
    .regex(
      /^\d{1,3}(\.\d{1,2})?$/,
      `Enter ${label} in US dollars, like 0.50 or 2.`,
    )
    .transform((v) => Math.round(Number(v) * 100) * 10_000)
    .refine(
      (v) => v <= max,
      `${label[0]!.toUpperCase()}${label.slice(1)} can be at most ${max / 1_000_000} US dollars.`,
    );

const dateOrNull = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .pipe(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
      .nullable(),
  );

export const autopilotSettingsSchema = z
  .object({
    weekday: z.coerce
      .number()
      .int()
      .min(1, "Choose a day.")
      .max(7, "Choose a day."),
    publishTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 17:00."),
    format: z.enum(AUTOPILOT_FORMATS, { message: "Choose a format." }),
    language: z.enum(["en", "hi"], { message: "Choose a language." }),
    topicCategories: z
      .array(z.enum(AUTOPILOT_CATEGORIES))
      .min(1, "Choose at least one topic category.")
      .max(8),
    audience: z
      .string()
      .trim()
      .max(300, "Keep the audience under 300 characters."),
    visibility: z.enum(["private", "unlisted"], {
      message: "Choose a visibility.",
    }),
    runBudgetUsd: usd("the cap per run", 20_000_000),
    monthBudgetUsd: usd("the monthly cap", 100_000_000),
    productionCapUsd: usd("the production cap", 100_000_000),
    pauseFrom: dateOrNull,
    pauseUntil: dateOrNull,
  })
  .superRefine((v, ctx) => {
    if (v.runBudgetUsd <= 0)
      ctx.addIssue({
        code: "custom",
        path: ["runBudgetUsd"],
        message: "A run needs a cap above zero.",
      });
    if (v.monthBudgetUsd < v.runBudgetUsd)
      ctx.addIssue({
        code: "custom",
        path: ["monthBudgetUsd"],
        message: "The monthly cap must be at least the cap per run.",
      });
    if ((v.pauseFrom === null) !== (v.pauseUntil === null))
      ctx.addIssue({
        code: "custom",
        path: ["pauseUntil"],
        message: "Give both pause dates, or neither.",
      });
    else if (v.pauseFrom && v.pauseUntil && v.pauseUntil < v.pauseFrom)
      ctx.addIssue({
        code: "custom",
        path: ["pauseUntil"],
        message: "The pause must end on or after its start.",
      });
  });
export type AutopilotSettingsInput = z.input<typeof autopilotSettingsSchema>;

/** Retries for a stage that failed for a reason that may pass (provider error, unusable answer). */
const RETRY_MINUTES = [10, 30];
const MAX_STAGE_ATTEMPTS = RETRY_MINUTES.length + 1;
const LEASE_MINUTES = 10;
/** Reasons that end the run at once: retrying cannot help, or would spend past a cap. */
const FINAL = new Set([
  "run_budget_cap",
  "month_budget_cap",
  "over_budget",
  "workspace_paused",
  "provider_off",
  "owner_lost_access",
  "autopilot_disabled",
  "no_workspace",
  "branding_too_long",
]);

/** Without `provider`, each run uses its own institute's AI account (ADR-0091). */
export type AutopilotDeps = { provider?: TextProvider };

async function workspaceIdOf(db: Database, tenantId: string): Promise<string> {
  const workspace = await loadWorkspace(db, tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  return workspace.id;
}

async function loadSettings(
  db: Database,
  tenantId: string,
  workspaceId: string,
) {
  const [row] = await db
    .select()
    .from(carryonAutopilotSettings)
    .where(
      and(
        eq(carryonAutopilotSettings.tenantId, tenantId),
        eq(carryonAutopilotSettings.workspaceId, workspaceId),
      ),
    );
  return row ?? null;
}

export type AutopilotView = {
  settings: {
    enabled: boolean;
    weekday: number;
    publishTime: string;
    format: (typeof AUTOPILOT_FORMATS)[number];
    language: "en" | "hi";
    topicCategories: AutopilotCategory[];
    audience: string;
    visibility: "private" | "unlisted";
    runBudgetMicroUsd: number;
    monthBudgetMicroUsd: number;
    productionCapMicroUsd: number;
    pauseFrom: string | null;
    pauseUntil: string | null;
    saved: boolean;
  };
  monthSpentMicroUsd: number;
  runs: {
    id: string;
    week: string;
    state: AutopilotRunState;
    stage: AutopilotStage;
    topic: string | null;
    contentType: "short" | "long_form" | null;
    script: string | null;
    projectId: string | null;
    projectApproved: boolean;
    plannedFor: Date;
    costMicroUsd: number;
    errorCode: string | null;
    stages: {
      stage: AutopilotStage;
      attempt: number;
      outcome: "succeeded" | "failed";
      errorCode: string | null;
      at: Date;
    }[];
  }[];
};

/** Settings (defaults when never saved: off) and the latest runs with their stage records. */
export async function getAutopilot(
  db: Database,
  context: AccessContext,
): Promise<AutopilotView> {
  if (!can(context, "carryon.read"))
    throw new CarryonError("project_not_found");
  const workspaceId = await workspaceIdOf(db, context.tenantId);
  const row = await loadSettings(db, context.tenantId, workspaceId);
  const runs = await db
    .select({
      run: carryonAutopilotRuns,
      projectStatus: carryonContentProjects.status,
    })
    .from(carryonAutopilotRuns)
    .leftJoin(
      carryonContentProjects,
      and(
        eq(carryonContentProjects.tenantId, carryonAutopilotRuns.tenantId),
        eq(carryonContentProjects.id, carryonAutopilotRuns.projectId),
      ),
    )
    .where(
      and(
        eq(carryonAutopilotRuns.tenantId, context.tenantId),
        eq(carryonAutopilotRuns.workspaceId, workspaceId),
      ),
    )
    .orderBy(desc(carryonAutopilotRuns.week))
    .limit(12);
  const stages = runs.length
    ? await db
        .select()
        .from(carryonAutopilotStages)
        .where(
          and(
            eq(carryonAutopilotStages.tenantId, context.tenantId),
            inArray(
              carryonAutopilotStages.runId,
              runs.map((r) => r.run.id),
            ),
          ),
        )
        .orderBy(carryonAutopilotStages.createdAt)
    : [];
  return {
    settings: {
      enabled: row?.enabled ?? false,
      weekday: row?.weekday ?? 5,
      publishTime: row?.publishTime ?? "17:00",
      format: row?.format ?? "short",
      language: row?.language ?? "en",
      topicCategories: (row?.topicCategories ?? []) as AutopilotCategory[],
      audience: row?.audience ?? "",
      visibility: row?.visibility ?? "private",
      runBudgetMicroUsd: row?.runBudgetMicroUsd ?? 0,
      monthBudgetMicroUsd: row?.monthBudgetMicroUsd ?? 0,
      productionCapMicroUsd: row?.productionCapMicroUsd ?? 0,
      pauseFrom: row?.pauseFrom ?? null,
      pauseUntil: row?.pauseUntil ?? null,
      saved: row !== null,
    },
    monthSpentMicroUsd: await monthSpent(db, context.tenantId, workspaceId),
    runs: runs.map(({ run, projectStatus }) => ({
      id: run.id,
      week: run.week,
      state: run.state,
      stage: run.stage,
      topic: run.topic,
      contentType: run.contentType,
      script: run.script,
      projectId: run.projectId,
      projectApproved: projectStatus === "approved",
      plannedFor: run.plannedFor,
      costMicroUsd: run.costMicroUsd,
      errorCode: run.errorCode,
      stages: stages
        .filter((s) => s.runId === run.id)
        .map((s) => ({
          stage: s.stage,
          attempt: s.attempt,
          outcome: s.outcome,
          errorCode: s.errorCode,
          at: s.createdAt,
        })),
    })),
  };
}

/** AutoPilot's AI spending this month (institute time zone), from its own stage records. */
async function monthSpent(
  db: Database,
  tenantId: string,
  workspaceId: string,
): Promise<number> {
  const [row] = await db
    .select({
      spent: sql<number>`coalesce(sum(${carryonAutopilotStages.costMicroUsd}), 0)::bigint`,
    })
    .from(carryonAutopilotStages)
    .innerJoin(
      carryonAutopilotRuns,
      and(
        eq(carryonAutopilotRuns.tenantId, carryonAutopilotStages.tenantId),
        eq(carryonAutopilotRuns.id, carryonAutopilotStages.runId),
      ),
    )
    .where(
      and(
        eq(carryonAutopilotStages.tenantId, tenantId),
        eq(carryonAutopilotRuns.workspaceId, workspaceId),
        sql`${carryonAutopilotStages.createdAt} >= (SELECT date_trunc('month', now() AT TIME ZONE ${tenantSettings.timezone}) AT TIME ZONE ${tenantSettings.timezone} FROM ${tenantSettings} WHERE ${tenantSettings.tenantId} = ${tenantId})`,
      ),
    );
  return Number(row?.spent ?? 0);
}

/** Saves the settings. Does not switch AutoPilot on or off; a running week keeps the caps it is checked against now. */
export async function saveAutopilotSettings(
  db: Database,
  context: AccessContext,
  input: AutopilotSettingsInput,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const data = autopilotSettingsSchema.parse(input);
  const workspaceId = await workspaceIdOf(db, context.tenantId);
  const values = {
    weekday: data.weekday,
    publishTime: data.publishTime,
    format: data.format,
    language: data.language,
    topicCategories: data.topicCategories,
    audience: data.audience,
    visibility: data.visibility,
    runBudgetMicroUsd: data.runBudgetUsd,
    monthBudgetMicroUsd: data.monthBudgetUsd,
    productionCapMicroUsd: data.productionCapUsd,
    pauseFrom: data.pauseFrom,
    pauseUntil: data.pauseUntil,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(carryonAutopilotSettings)
      .values({ tenantId: context.tenantId, workspaceId, ...values })
      .onConflictDoUpdate({
        target: [
          carryonAutopilotSettings.tenantId,
          carryonAutopilotSettings.workspaceId,
        ],
        set: values,
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_settings_saved",
      resourceType: "carryon_autopilot_settings",
      resourceId: workspaceId,
      newValues: values,
    });
  });
}

/** Switches AutoPilot on: needs saved settings with caps, and an explicit confirmation. Audited. */
export async function enableAutopilot(
  db: Database,
  context: AccessContext,
  confirm: boolean,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!confirm) throw new CarryonError("confirmation_required");
  const workspaceId = await workspaceIdOf(db, context.tenantId);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(carryonAutopilotSettings)
      .where(
        and(
          eq(carryonAutopilotSettings.tenantId, context.tenantId),
          eq(carryonAutopilotSettings.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!row || row.runBudgetMicroUsd <= 0 || row.topicCategories.length === 0)
      throw new CarryonError("autopilot_not_configured");
    if (row.enabled) return;
    await tx
      .update(carryonAutopilotSettings)
      .set({ enabled: true, actingUserId: context.userId })
      .where(eq(carryonAutopilotSettings.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_enabled",
      resourceType: "carryon_autopilot_settings",
      resourceId: workspaceId,
      newValues: {
        runBudgetMicroUsd: row.runBudgetMicroUsd,
        monthBudgetMicroUsd: row.monthBudgetMicroUsd,
      },
    });
  });
}

/**
 * Switches AutoPilot off: no new runs; runs still being prepared or waiting for approval are cancelled. Approved runs,
 * the content projects and anything uploaded or published are left exactly as they are. Audited.
 */
export async function disableAutopilot(
  db: Database,
  context: AccessContext,
): Promise<{ cancelled: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const workspaceId = await workspaceIdOf(db, context.tenantId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: carryonAutopilotSettings.id,
        enabled: carryonAutopilotSettings.enabled,
      })
      .from(carryonAutopilotSettings)
      .where(
        and(
          eq(carryonAutopilotSettings.tenantId, context.tenantId),
          eq(carryonAutopilotSettings.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!row?.enabled) return { cancelled: 0 };
    await tx
      .update(carryonAutopilotSettings)
      .set({ enabled: false })
      .where(eq(carryonAutopilotSettings.id, row.id));
    const cancelled = await tx
      .update(carryonAutopilotRuns)
      .set({
        state: "cancelled",
        leaseUntil: null,
        decidedAt: new Date(),
        decidedByUserId: context.userId,
      })
      .where(
        and(
          eq(carryonAutopilotRuns.tenantId, context.tenantId),
          eq(carryonAutopilotRuns.workspaceId, workspaceId),
          inArray(carryonAutopilotRuns.state, [
            "running",
            "ready_for_approval",
            "failed",
          ]),
        ),
      )
      .returning({ id: carryonAutopilotRuns.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_disabled",
      resourceType: "carryon_autopilot_settings",
      resourceId: workspaceId,
      newValues: { cancelledRuns: cancelled.map((r) => r.id) },
    });
    return { cancelled: cancelled.length };
  });
}

async function lockRun(db: Database, context: AccessContext, runId: string) {
  if (!z.string().uuid().safeParse(runId).success)
    throw new CarryonError("autopilot_run_not_found");
  const [run] = await db
    .select()
    .from(carryonAutopilotRuns)
    .where(
      and(
        eq(carryonAutopilotRuns.tenantId, context.tenantId),
        eq(carryonAutopilotRuns.id, runId),
      ),
    );
  if (!run) throw new CarryonError("autopilot_run_not_found");
  return run;
}

/**
 * The owner approves a prepared run. The project's metadata must already be approved (Phase 31), so what is approved
 * here is the whole package. Only then will Phase 32 accept a video for this project.
 */
export async function approveAutopilotRun(
  db: Database,
  context: AccessContext,
  runId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const run = await lockRun(db, context, runId);
  if (run.state !== "ready_for_approval") throw new CarryonError("wrong_state");
  const [project] = await db
    .select({ status: carryonContentProjects.status })
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, run.projectId!),
      ),
    );
  if (project?.status !== "approved") throw new CarryonError("not_approved");
  await db.transaction(async (tx) => {
    const done = await tx
      .update(carryonAutopilotRuns)
      .set({
        state: "approved",
        decidedAt: new Date(),
        decidedByUserId: context.userId,
      })
      .where(
        and(
          eq(carryonAutopilotRuns.id, run.id),
          eq(carryonAutopilotRuns.state, "ready_for_approval"),
        ),
      )
      .returning({ id: carryonAutopilotRuns.id });
    if (done.length === 0) throw new CarryonError("wrong_state");
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_run_approved",
      resourceType: "carryon_autopilot_run",
      resourceId: run.id,
      newValues: { week: run.week, projectId: run.projectId },
    });
  });
}

/** Skips the week: after a failure, or when the prepared video is not good enough (README §26.7). Final. */
export async function skipAutopilotWeek(
  db: Database,
  context: AccessContext,
  runId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const run = await lockRun(db, context, runId);
  await db.transaction(async (tx) => {
    const done = await tx
      .update(carryonAutopilotRuns)
      .set({
        state: "skipped",
        leaseUntil: null,
        decidedAt: new Date(),
        decidedByUserId: context.userId,
      })
      .where(
        and(
          eq(carryonAutopilotRuns.id, run.id),
          inArray(carryonAutopilotRuns.state, [
            "running",
            "failed",
            "ready_for_approval",
          ]),
        ),
      )
      .returning({ id: carryonAutopilotRuns.id });
    if (done.length === 0) throw new CarryonError("wrong_state");
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_week_skipped",
      resourceType: "carryon_autopilot_run",
      resourceId: run.id,
      newValues: { week: run.week, stage: run.stage, errorCode: run.errorCode },
    });
  });
}

/** Tries a failed run again from the stage that failed. Only while AutoPilot is on. */
export async function retryAutopilotRun(
  db: Database,
  context: AccessContext,
  runId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const run = await lockRun(db, context, runId);
  const settings = await loadSettings(db, context.tenantId, run.workspaceId);
  if (!settings?.enabled) throw new CarryonError("autopilot_disabled");
  await db.transaction(async (tx) => {
    const done = await tx
      .update(carryonAutopilotRuns)
      .set({
        state: "running",
        attempts: 0,
        errorCode: null,
        nextAttemptAt: new Date(),
        leaseUntil: null,
      })
      .where(
        and(
          eq(carryonAutopilotRuns.id, run.id),
          eq(carryonAutopilotRuns.state, "failed"),
        ),
      )
      .returning({ id: carryonAutopilotRuns.id });
    if (done.length === 0) throw new CarryonError("wrong_state");
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.autopilot_run_retried",
      resourceType: "carryon_autopilot_run",
      resourceId: run.id,
      newValues: { week: run.week, stage: run.stage },
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The scheduler (called from the CarryON cron)
// ---------------------------------------------------------------------------------------------------------------------

/** Makes this week's run for every workspace with AutoPilot on, not paused, and before this week's planned time. */
export async function scheduleAutopilotRuns(
  db: Database,
  now = new Date(),
): Promise<{ created: number }> {
  const rows = await db
    .select({
      settings: carryonAutopilotSettings,
      timezone: tenantSettings.timezone,
      workspaceStatus: carryonWorkspaces.status,
    })
    .from(carryonAutopilotSettings)
    .innerJoin(
      carryonWorkspaces,
      and(
        eq(carryonWorkspaces.tenantId, carryonAutopilotSettings.tenantId),
        eq(carryonWorkspaces.id, carryonAutopilotSettings.workspaceId),
      ),
    )
    .innerJoin(
      tenantSettings,
      eq(tenantSettings.tenantId, carryonAutopilotSettings.tenantId),
    )
    .where(eq(carryonAutopilotSettings.enabled, true));
  let created = 0;
  for (const { settings, timezone, workspaceStatus } of rows) {
    if (workspaceStatus !== "active") continue;
    const { week, localDate } = isoWeekOf(now, timezone);
    if (isPaused(localDate, settings.pauseFrom, settings.pauseUntil)) continue;
    const planned = plannedFor(
      now,
      timezone,
      settings.weekday,
      settings.publishTime,
    );
    // Switched on too late in the week: wait for next week rather than rush a video.
    if (now.getTime() >= planned.getTime()) continue;
    const inserted = await db
      .insert(carryonAutopilotRuns)
      .values({
        tenantId: settings.tenantId,
        workspaceId: settings.workspaceId,
        week,
        language: settings.language,
        plannedFor: planned,
        nextAttemptAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: carryonAutopilotRuns.id });
    if (inserted.length) {
      created += 1;
      await writeAuditLog(db, {
        tenantId: settings.tenantId,
        actorUserId: settings.actingUserId,
        source: "script",
        requestId: null,
        action: "carryon.autopilot_run_created",
        resourceType: "carryon_autopilot_run",
        resourceId: inserted[0]!.id,
        newValues: { week },
      });
    }
  }
  return { created };
}

class CapHit extends Error {
  constructor(public readonly code: "run_budget_cap" | "month_budget_cap") {
    super(code);
  }
}

/**
 * Wraps the provider so every AI call of a stage is checked against the run's and the month's caps BEFORE it is sent,
 * and so the stage learns what it cost. A refused call costs nothing and is recorded by runAiText as failed.
 */
function cappedProvider(
  provider: TextProvider,
  room: { run: number; month: number },
) {
  let spent = 0;
  let hit: CapHit | null = null;
  const wrapped: TextProvider = {
    ...provider,
    kind: provider.kind,
    model: provider.model,
    pricing: provider.pricing,
    async generate(request) {
      const worst = worstCaseMicroUsd(provider.pricing, request);
      if (spent + worst > room.run) hit = new CapHit("run_budget_cap");
      else if (spent + worst > room.month) hit = new CapHit("month_budget_cap");
      if (hit) return { ok: false, code: hit.code, retryable: false };
      const result = await provider.generate(request);
      spent += result.ok
        ? costMicroUsd(
            provider.pricing,
            result.inputTokens,
            result.outputTokens,
          )
        : result.code === "network" || result.code === "provider_crashed"
          ? worst
          : 0;
      return result;
    },
  };
  return { provider: wrapped, spent: () => spent, hit: () => hit };
}

type Run = typeof carryonAutopilotRuns.$inferSelect;
type Settings = typeof carryonAutopilotSettings.$inferSelect;

/** Topics already used by this workspace (AutoPilot runs and any project), so a week never repeats one. */
async function usedTopics(db: Database, run: Run): Promise<string[]> {
  const [runs, projects] = await Promise.all([
    db
      .select({ topic: carryonAutopilotRuns.topic })
      .from(carryonAutopilotRuns)
      .where(
        and(
          eq(carryonAutopilotRuns.tenantId, run.tenantId),
          eq(carryonAutopilotRuns.workspaceId, run.workspaceId),
          sql`${carryonAutopilotRuns.topic} IS NOT NULL`,
        ),
      )
      .orderBy(desc(carryonAutopilotRuns.createdAt))
      .limit(200),
    db
      .select({ topic: carryonContentProjects.topic })
      .from(carryonContentProjects)
      .where(eq(carryonContentProjects.tenantId, run.tenantId))
      .orderBy(desc(carryonContentProjects.createdAt))
      .limit(200),
  ]);
  return [...runs.map((r) => r.topic!), ...projects.map((p) => p.topic)];
}

/** Does one stage; returns the fields to save on the run. Throws CarryonError or CapHit on failure. */
async function doStage(
  db: Database,
  owner: AccessContext,
  run: Run,
  settings: Settings,
  provider: TextProvider,
): Promise<{ next: Partial<Run>; usageId: string | null }> {
  switch (run.stage) {
    case "topic": {
      const used = await usedTopics(db, run);
      const categories = settings.topicCategories as AutopilotCategory[];
      const answer = await runAiText(
        db,
        owner,
        {
          purpose: "autopilot_topic",
          request: topicRequest({
            categories,
            audience: settings.audience,
            language: run.language,
            format: settings.format,
            recent: used.slice(0, 40),
          }),
        },
        provider,
      );
      const picked = pickTopic(answer.text, {
        categories,
        format: settings.format,
        used: new Set(used.map(topicKey)),
      });
      if (!picked) throw new CarryonError("ai_output_invalid");
      return {
        next: {
          stage: "script",
          topic: picked.title,
          category: picked.category,
          contentType: picked.contentType,
        },
        usageId: answer.usageId,
      };
    }
    case "script": {
      const answer = await runAiText(
        db,
        owner,
        {
          purpose: "autopilot_script",
          request: scriptRequest({
            topic: run.topic!,
            contentType: run.contentType!,
            language: run.language,
            audience: settings.audience,
          }),
        },
        provider,
      );
      const script = cleanScript(answer.text);
      if (!script) throw new CarryonError("ai_output_invalid");
      return { next: { stage: "project", script }, usageId: answer.usageId };
    }
    case "project": {
      // At most once: the project id is saved in the same step, and a run keeps its project (database guard).
      if (run.projectId) return { next: { stage: "metadata" }, usageId: null };
      const { id } = await createProject(db, owner, {
        contentType: run.contentType!,
        topic: run.topic!,
        language: run.language,
        notes: `Prepared by AutoPilot for ${run.week}. The script is on the AutoPilot page; check every line marked [CHECK].`,
      });
      return { next: { stage: "metadata", projectId: id }, usageId: null };
    }
    case "metadata":
      await generateMetadata(db, owner, run.projectId!, provider);
      return { next: { stage: "thumbnail" }, usageId: null };
    case "thumbnail":
      await generateThumbnailBrief(db, owner, run.projectId!, provider);
      return {
        next: { stage: "done", state: "ready_for_approval" },
        usageId: null,
      };
    default:
      return { next: {}, usageId: null };
  }
}

/** Moves due runs forward, each under a lease so two cron calls never work on the same run. */
export async function advanceAutopilotRuns(
  db: Database,
  deps: AutopilotDeps = {},
  now = new Date(),
  limit = 5,
): Promise<{ advanced: number; ready: number; failed: number }> {
  const due = await db
    .select({ id: carryonAutopilotRuns.id })
    .from(carryonAutopilotRuns)
    .where(
      and(
        eq(carryonAutopilotRuns.state, "running"),
        lte(carryonAutopilotRuns.nextAttemptAt, now),
        or(
          isNull(carryonAutopilotRuns.leaseUntil),
          lt(carryonAutopilotRuns.leaseUntil, now),
        ),
      ),
    )
    .orderBy(carryonAutopilotRuns.nextAttemptAt)
    .limit(limit);
  const totals = { advanced: 0, ready: 0, failed: 0 };
  for (const { id } of due) {
    const [run] = await db
      .update(carryonAutopilotRuns)
      .set({ leaseUntil: new Date(now.getTime() + LEASE_MINUTES * 60_000) })
      .where(
        and(
          eq(carryonAutopilotRuns.id, id),
          eq(carryonAutopilotRuns.state, "running"),
          or(
            isNull(carryonAutopilotRuns.leaseUntil),
            lt(carryonAutopilotRuns.leaseUntil, now),
          ),
        ),
      )
      .returning();
    if (!run) continue;
    const outcome = await advanceRun(db, run, deps, now);
    totals.advanced += 1;
    if (outcome === "ready") totals.ready += 1;
    if (outcome === "failed") totals.failed += 1;
  }
  return totals;
}

async function advanceRun(
  db: Database,
  claimed: Run,
  deps: AutopilotDeps,
  now: Date,
): Promise<"ready" | "failed" | "waiting" | "stopped"> {
  let run = claimed;
  const provider =
    deps.provider ?? (await textProviderFor(db, claimed.tenantId));
  while (run.stage !== "done") {
    const settings = await loadSettings(db, run.tenantId, run.workspaceId);
    // Switched off meanwhile: disable already cancelled the run; never start another stage.
    if (!settings?.enabled) return "stopped";
    const owner = settings.actingUserId
      ? await loadAccessContext(db, {
          userId: settings.actingUserId,
          tenantId: run.tenantId,
        })
      : null;
    const attempt = run.attempts + 1;
    const spentMonth = await monthSpent(db, run.tenantId, run.workspaceId);
    const capped = cappedProvider(provider, {
      run: settings.runBudgetMicroUsd - run.costMicroUsd,
      month: settings.monthBudgetMicroUsd - spentMonth,
    });
    let result: { next: Partial<Run>; usageId: string | null } | null = null;
    let errorCode: string;
    try {
      if (!owner || !can(owner, "carryon.manage"))
        throw new CarryonError("owner_lost_access");
      result = await doStage(db, owner, run, settings, capped.provider);
      errorCode = "";
    } catch (error) {
      const hit = capped.hit();
      errorCode = hit
        ? hit.code
        : error instanceof CarryonError
          ? error.reason
          : "stage_crashed";
    }
    const cost = capped.spent();
    const stage = run.stage as Exclude<AutopilotStage, "done">;
    const next = await db.transaction(async (tx) => {
      await tx.insert(carryonAutopilotStages).values({
        tenantId: run.tenantId,
        runId: run.id,
        stage,
        attempt,
        outcome: result ? "succeeded" : "failed",
        usageId: result?.usageId ?? null,
        costMicroUsd: cost,
        errorCode: result ? null : errorCode,
      });
      const finalFailure =
        !result && (FINAL.has(errorCode) || attempt >= MAX_STAGE_ATTEMPTS);
      const values: Partial<Run> = result
        ? { ...result.next, attempts: 0, errorCode: null }
        : finalFailure
          ? { state: "failed", errorCode, attempts: attempt, leaseUntil: null }
          : {
              errorCode,
              attempts: attempt,
              leaseUntil: null,
              nextAttemptAt: new Date(
                now.getTime() + RETRY_MINUTES[attempt - 1]! * 60_000,
              ),
            };
      if (result?.next.state === "ready_for_approval") values.leaseUntil = null;
      const [updated] = await tx
        .update(carryonAutopilotRuns)
        .set({
          ...values,
          costMicroUsd: sql`${carryonAutopilotRuns.costMicroUsd} + ${cost}`,
        })
        // Cancelled or skipped meanwhile: the run is final and stays as it is.
        .where(
          and(
            eq(carryonAutopilotRuns.id, run.id),
            eq(carryonAutopilotRuns.state, "running"),
          ),
        )
        .returning();
      await writeAuditLog(tx, {
        tenantId: run.tenantId,
        actorUserId: settings.actingUserId,
        source: "script",
        requestId: null,
        action: result
          ? "carryon.autopilot_stage_done"
          : "carryon.autopilot_stage_failed",
        resourceType: "carryon_autopilot_run",
        resourceId: run.id,
        newValues: {
          stage,
          attempt,
          costMicroUsd: cost,
          errorCode: result ? null : errorCode,
        },
      });
      return updated ?? null;
    });
    if (!next) return "stopped";
    if (!result) return next.state === "failed" ? "failed" : "waiting";
    run = next;
  }
  return "ready";
}

/** Cron entry: schedule this week's runs, then move due runs forward. */
export async function autopilotTick(
  db: Database,
  deps: AutopilotDeps = {},
  now = new Date(),
): Promise<{
  created: number;
  advanced: number;
  ready: number;
  failed: number;
}> {
  const { created } = await scheduleAutopilotRuns(db, now);
  return { created, ...(await advanceAutopilotRuns(db, deps, now)) };
}
