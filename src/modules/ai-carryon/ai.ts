import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  aiBudgets,
  aiUsageLogs,
  carryonWorkspaces,
  type AiUsageStatus,
} from "@/lib/db/schema/carryon";
import { tenantSettings } from "@/lib/db/schema/tenancy";
import {
  costMicroUsd,
  worstCaseMicroUsd,
  type TextProvider,
  type TextRequest,
} from "@/integrations/ai-providers";
import { textProviderFor } from "@/modules/service-accounts/providers";
import { type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CarryonError } from "./errors";
import { loadWorkspace } from "./workspace";

/**
 * The one way CarryON calls an AI model (Phase 29B, ADR-0036). Before every call:
 *
 * 1. the workspace must exist and be active;
 * 2. under a lock on the workspace's budget row, this month's spend (finished calls at their real cost, unfinished
 *    ones at their reserved worst case) plus this call's worst case must fit the monthly limit, or the call is
 *    recorded as BLOCKED and refused;
 * 3. the worst case is reserved in the usage log, the lock is released and the provider is called;
 * 4. the row is finished with the real token counts and cost (a crash or lost connection keeps the reserved cost,
 *    because the provider may have billed it).
 *
 * The prompt and answer are never stored or logged. Callers check permissions; this function takes the institute and
 * the person from an access context, never from input.
 */
export type AiCallInput = {
  /** What the call is for, e.g. "provider_check" or (later) "metadata". Lowercase letters and _. */
  purpose: string;
  request: TextRequest;
};

export type AiCallResult = {
  text: string;
  usageId: string;
  costMicroUsd: number;
  inputTokens: number;
  outputTokens: number;
};

/** Midnight on the 1st of this month in the institute's time zone, as SQL. */
const monthStart = (tenantId: string) =>
  sql`(SELECT date_trunc('month', now() AT TIME ZONE ${tenantSettings.timezone}) AT TIME ZONE ${tenantSettings.timezone} FROM ${tenantSettings} WHERE ${tenantSettings.tenantId} = ${tenantId})`;

/** What counts against the budget: real cost when finished, the reservation while running, nothing when blocked. */
const counted = sql<number>`coalesce(sum(CASE ${aiUsageLogs.status} WHEN 'reserved' THEN ${aiUsageLogs.reservedMicroUsd} WHEN 'blocked' THEN 0 ELSE ${aiUsageLogs.costMicroUsd} END), 0)::bigint`;

async function spentThisMonth(
  db: DbExecutor,
  tenantId: string,
  workspaceId: string,
): Promise<number> {
  const [row] = await db
    .select({ spent: counted })
    .from(aiUsageLogs)
    .where(
      and(
        eq(aiUsageLogs.tenantId, tenantId),
        eq(aiUsageLogs.workspaceId, workspaceId),
        sql`${aiUsageLogs.createdAt} >= ${monthStart(tenantId)}`,
      ),
    );
  return Number(row?.spent ?? 0);
}

export async function runAiText(
  db: Database,
  actor: Pick<AccessContext, "tenantId" | "userId">,
  input: AiCallInput,
  given?: TextProvider,
): Promise<AiCallResult> {
  if (!/^[a-z][a-z_]{0,39}$/.test(input.purpose))
    throw new Error("purpose must be lowercase letters and _");
  if (
    !Number.isInteger(input.request.maxOutputTokens) ||
    input.request.maxOutputTokens < 1 ||
    input.request.maxOutputTokens > 8000
  )
    throw new Error("maxOutputTokens must be 1 to 8000");
  const provider = given ?? (await textProviderFor(db, actor.tenantId));
  if (provider.kind === "off") throw new CarryonError("provider_off");

  const workspace = await loadWorkspace(db, actor.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const worstCase = worstCaseMicroUsd(provider.pricing, input.request);
  const label = {
    tenantId: actor.tenantId,
    workspaceId: workspace.id,
    purpose: input.purpose,
    provider: provider.kind,
    model: provider.model.slice(0, 100),
    createdByUserId: actor.userId,
  };

  const reservation = await db.transaction(async (tx) => {
    // The lock: every call for this workspace queues here, so two calls cannot both fit the last of the budget.
    const [budget] = await tx
      .select({ limit: aiBudgets.monthlyLimitMicroUsd })
      .from(aiBudgets)
      .where(
        and(
          eq(aiBudgets.tenantId, actor.tenantId),
          eq(aiBudgets.workspaceId, workspace.id),
        ),
      )
      .for("update");
    const [current] = await tx
      .select({ status: carryonWorkspaces.status })
      .from(carryonWorkspaces)
      .where(
        and(
          eq(carryonWorkspaces.tenantId, actor.tenantId),
          eq(carryonWorkspaces.id, workspace.id),
        ),
      );
    if (current?.status !== "active")
      return { refused: "workspace_paused" as const };
    const limit = budget?.limit ?? 0;
    const spent = await spentThisMonth(tx, actor.tenantId, workspace.id);
    if (spent + worstCase > limit) {
      await tx.insert(aiUsageLogs).values({
        ...label,
        status: "blocked",
        reservedMicroUsd: worstCase,
        costMicroUsd: 0,
        errorCode: "over_budget",
        completedAt: new Date(),
      });
      return { refused: "over_budget" as const };
    }
    const [row] = await tx
      .insert(aiUsageLogs)
      .values({ ...label, status: "reserved", reservedMicroUsd: worstCase })
      .returning({ id: aiUsageLogs.id });
    return { refused: null, usageId: row!.id };
  });
  if (reservation.refused) throw new CarryonError(reservation.refused);

  let result: Awaited<ReturnType<TextProvider["generate"]>>;
  try {
    result = await provider.generate(input.request);
  } catch {
    result = { ok: false, code: "provider_crashed", retryable: true };
  }

  const finish = (values: {
    status: Extract<AiUsageStatus, "succeeded" | "failed">;
    costMicroUsd: number;
    inputTokens?: number | null;
    outputTokens?: number | null;
    errorCode?: string | null;
    model?: string;
  }) =>
    db
      .update(aiUsageLogs)
      .set({ ...values, completedAt: new Date() })
      .where(
        and(
          eq(aiUsageLogs.tenantId, actor.tenantId),
          eq(aiUsageLogs.id, reservation.usageId),
        ),
      );

  if (!result.ok) {
    // A lost connection or crash may still have been billed: keep the reservation as the cost. A clear refusal is free.
    const maybeBilled =
      result.code === "network" || result.code === "provider_crashed";
    await finish({
      status: "failed",
      costMicroUsd: maybeBilled ? worstCase : 0,
      errorCode: /^[a-z0-9_]{1,60}$/.test(result.code)
        ? result.code
        : "provider_error",
    });
    throw new CarryonError("provider_failed");
  }
  const cost = costMicroUsd(
    provider.pricing,
    result.inputTokens,
    result.outputTokens,
  );
  await finish({
    status: "succeeded",
    costMicroUsd: cost,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    model: result.model.slice(0, 100) || label.model,
  });
  return {
    text: result.text,
    usageId: reservation.usageId,
    costMicroUsd: cost,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}

/**
 * The owner's "check the AI provider" button: a tiny fixed prompt with no institute data, counted against the budget
 * like any other call.
 */
export async function checkTextProvider(
  db: Database,
  context: AccessContext,
  provider?: TextProvider,
): Promise<AiCallResult> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return runAiText(
    db,
    context,
    {
      purpose: "provider_check",
      request: {
        system: "You are a connection check. Answer with one word.",
        prompt: "Reply with the single word OK.",
        maxOutputTokens: 5,
        temperature: 0,
      },
    },
    provider,
  );
}

// ------------------------------------------------------------ usage view

export type UsageRow = {
  id: string;
  purpose: string;
  provider: string;
  model: string;
  status: AiUsageStatus;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicroUsd: number;
  errorCode: string | null;
  createdAt: Date;
};

export type UsageSummary = {
  limitMicroUsd: number;
  spentMicroUsd: number;
  remainingMicroUsd: number;
  calls: Record<AiUsageStatus, number>;
  recent: UsageRow[];
};

/** This month's spend against the limit, calls by status, and the latest calls (`carryon.read`). */
export async function getUsageSummary(
  db: Database,
  context: AccessContext,
  options: { recent?: number } = {},
): Promise<UsageSummary> {
  assertCan(context, "carryon.read");
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const [budget] = await db
    .select({ limit: aiBudgets.monthlyLimitMicroUsd })
    .from(aiBudgets)
    .where(
      and(
        eq(aiBudgets.tenantId, context.tenantId),
        eq(aiBudgets.workspaceId, workspace.id),
      ),
    );
  const scope = and(
    eq(aiUsageLogs.tenantId, context.tenantId),
    eq(aiUsageLogs.workspaceId, workspace.id),
  );
  const thisMonth = and(
    scope,
    sql`${aiUsageLogs.createdAt} >= ${monthStart(context.tenantId)}`,
  );
  const [spentRows, byStatus, recent] = await Promise.all([
    db.select({ spent: counted }).from(aiUsageLogs).where(thisMonth),
    db
      .select({
        status: aiUsageLogs.status,
        n: sql<number>`count(*)::int`,
      })
      .from(aiUsageLogs)
      .where(thisMonth)
      .groupBy(aiUsageLogs.status),
    db
      .select({
        id: aiUsageLogs.id,
        purpose: aiUsageLogs.purpose,
        provider: aiUsageLogs.provider,
        model: aiUsageLogs.model,
        status: aiUsageLogs.status,
        inputTokens: aiUsageLogs.inputTokens,
        outputTokens: aiUsageLogs.outputTokens,
        costMicroUsd: aiUsageLogs.costMicroUsd,
        errorCode: aiUsageLogs.errorCode,
        createdAt: aiUsageLogs.createdAt,
      })
      .from(aiUsageLogs)
      .where(scope)
      .orderBy(desc(aiUsageLogs.createdAt))
      .limit(Math.min(Math.max(options.recent ?? 25, 1), 100)),
  ]);
  const limit = budget?.limit ?? 0;
  const spent = Number(spentRows[0]?.spent ?? 0);
  const calls = { reserved: 0, succeeded: 0, failed: 0, blocked: 0 };
  for (const r of byStatus) calls[r.status] = r.n;
  return {
    limitMicroUsd: limit,
    spentMicroUsd: spent,
    remainingMicroUsd: Math.max(limit - spent, 0),
    calls,
    recent,
  };
}

/** Which kind of text provider this institute has (off, mock or grok), for the settings screen. */
export async function textProviderKind(
  db: Database,
  context: Pick<AccessContext, "tenantId">,
): Promise<TextProvider["kind"]> {
  return (await textProviderFor(db, context.tenantId)).kind;
}
