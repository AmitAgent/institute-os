import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  assistantBudgets,
  assistantUsage,
  type AssistantToolName,
  type RoleAudience,
  type RoleStep,
} from "@/lib/db/schema/assistant";
import { tenantSettings } from "@/lib/db/schema/tenancy";
import {
  costMicroUsd,
  worstCaseMicroUsd,
  type TextProvider,
  type TextRequest,
} from "@/integrations/ai-providers";
import { textProviderFor } from "@/modules/service-accounts/providers";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * The assistant's own AI budget and usage log (Phase 48, ADR-0056), kept apart from CarryON's. Same safety as
 * ADR-0036: under a lock on the budget row, this month's spend plus the worst case of this call must fit, or the call is
 * recorded as BLOCKED; the worst case is reserved, then finished with the real cost. The question and answer are never
 * stored; only counts, cost and the tool chosen.
 */
export type AssistantErrorCode =
  | "no_budget"
  | "over_budget"
  | "daily_limit"
  | "provider_off"
  | "provider_failed";

export class AssistantError extends Error {
  constructor(readonly code: AssistantErrorCode) {
    super(code);
    this.name = "AssistantError";
  }
}

const monthStart = (tenantId: string) =>
  sql`(SELECT date_trunc('month', now() AT TIME ZONE ${tenantSettings.timezone}) AT TIME ZONE ${tenantSettings.timezone} FROM ${tenantSettings} WHERE ${tenantSettings.tenantId} = ${tenantId})`;

const dayStart = (tenantId: string) =>
  sql`(SELECT date_trunc('day', now() AT TIME ZONE ${tenantSettings.timezone}) AT TIME ZONE ${tenantSettings.timezone} FROM ${tenantSettings} WHERE ${tenantSettings.tenantId} = ${tenantId})`;

/** A call by the teacher or student assistant (Phase 91, ADR-0100). */
export type RoleCall = {
  audience: RoleAudience;
  step: RoleStep;
  /** Questions this person may ask today; checked on the `choose` call, under the budget lock. */
  dailyLimit: number;
  /** The screens this call chose (`choose`) or read (`answer`): keys only. */
  screensOf: (text: string) => string[];
};

/** Questions this person asked the role assistants today, in the institute's time zone. Unsent and free failed ones do not count. */
export async function roleQuestionsToday(
  db: DbExecutor,
  actor: Pick<AccessContext, "tenantId" | "userId">,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(assistantUsage)
    .where(
      and(
        eq(assistantUsage.tenantId, actor.tenantId),
        eq(assistantUsage.userId, actor.userId),
        eq(assistantUsage.step, "choose"),
        sql`${assistantUsage.status} <> 'blocked' AND NOT (${assistantUsage.status} = 'failed' AND ${assistantUsage.costMicroUsd} = 0)`,
        sql`${assistantUsage.createdAt} >= ${dayStart(actor.tenantId)}`,
      ),
    );
  return Number(row?.n ?? 0);
}

const counted = sql<number>`coalesce(sum(CASE ${assistantUsage.status} WHEN 'reserved' THEN ${assistantUsage.reservedMicroUsd} WHEN 'blocked' THEN 0 ELSE ${assistantUsage.costMicroUsd} END), 0)::bigint`;

async function spentThisMonth(db: DbExecutor, tenantId: string) {
  const [row] = await db
    .select({ spent: counted, calls: sql<number>`count(*)::int` })
    .from(assistantUsage)
    .where(
      and(
        eq(assistantUsage.tenantId, tenantId),
        sql`${assistantUsage.createdAt} >= ${monthStart(tenantId)}`,
      ),
    );
  return { spent: Number(row?.spent ?? 0), calls: Number(row?.calls ?? 0) };
}

/**
 * Calls the model once for this person, inside the budget. `toolsOf` reads the answer and says which tools it chose,
 * so the finished row records them (names only).
 */
export async function runAssistantModel(
  db: Database,
  actor: Pick<AccessContext, "tenantId" | "userId">,
  request: TextRequest,
  toolsOf: (text: string) => AssistantToolName[],
  given?: TextProvider,
  role?: RoleCall,
): Promise<{ text: string; usageId: string }> {
  const provider = given ?? (await textProviderFor(db, actor.tenantId));
  if (provider.kind === "off") throw new AssistantError("provider_off");
  const worstCase = worstCaseMicroUsd(provider.pricing, request);
  const label = {
    tenantId: actor.tenantId,
    userId: actor.userId,
    provider: provider.kind,
    model: provider.model.slice(0, 100) || "unknown",
    ...(role ? { audience: role.audience, step: role.step } : {}),
  };
  const reservation = await db.transaction(async (tx) => {
    const [budget] = await tx
      .select({ limit: assistantBudgets.monthlyLimitMicroUsd })
      .from(assistantBudgets)
      .where(eq(assistantBudgets.tenantId, actor.tenantId))
      .for("update");
    if (!budget) return { refused: "no_budget" as const };
    if (
      role?.step === "choose" &&
      (await roleQuestionsToday(tx, actor)) >= role.dailyLimit
    )
      return { refused: "daily_limit" as const };
    const { spent } = await spentThisMonth(tx, actor.tenantId);
    if (spent + worstCase > budget.limit) {
      await tx.insert(assistantUsage).values({
        ...label,
        status: "blocked",
        reservedMicroUsd: worstCase,
        errorCode: "over_budget",
        completedAt: new Date(),
      });
      return { refused: "over_budget" as const };
    }
    const [row] = await tx
      .insert(assistantUsage)
      .values({ ...label, status: "reserved", reservedMicroUsd: worstCase })
      .returning({ id: assistantUsage.id });
    return { refused: null, usageId: row!.id };
  });
  if (reservation.refused) throw new AssistantError(reservation.refused);

  let result: Awaited<ReturnType<TextProvider["generate"]>>;
  try {
    result = await provider.generate(request);
  } catch {
    result = { ok: false, code: "provider_crashed", retryable: true };
  }
  const finish = (values: Partial<typeof assistantUsage.$inferInsert>) =>
    db
      .update(assistantUsage)
      .set({ ...values, completedAt: new Date() })
      .where(
        and(
          eq(assistantUsage.tenantId, actor.tenantId),
          eq(assistantUsage.id, reservation.usageId),
        ),
      );
  if (!result.ok) {
    const maybeBilled =
      result.code === "network" || result.code === "provider_crashed";
    await finish({
      status: "failed",
      costMicroUsd: maybeBilled ? worstCase : 0,
      errorCode: /^[a-z0-9_]{1,60}$/.test(result.code)
        ? result.code
        : "provider_error",
    });
    throw new AssistantError("provider_failed");
  }
  await finish({
    status: "succeeded",
    costMicroUsd: costMicroUsd(
      provider.pricing,
      result.inputTokens,
      result.outputTokens,
    ),
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    model: result.model.slice(0, 100) || label.model,
    toolNames: toolsOf(result.text),
    ...(role ? { screenKeys: role.screensOf(result.text) } : {}),
  });
  return { text: result.text, usageId: reservation.usageId };
}

export type AssistantUsageSummary = {
  limitMicroUsd: number | null;
  spentMicroUsd: number;
  calls: number;
  byTool: { tool: string; calls: number }[];
  /** Phase 91: questions to the teacher and student assistants. */
  byAudience: Record<RoleAudience, number>;
};

/** This month's spend, calls and tools (`assistant.manage`, every branch). Never what was asked. */
export async function getAssistantUsage(
  db: Database,
  context: AccessContext,
): Promise<AssistantUsageSummary> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  const [budget] = await db
    .select({ limit: assistantBudgets.monthlyLimitMicroUsd })
    .from(assistantBudgets)
    .where(eq(assistantBudgets.tenantId, context.tenantId));
  const { spent, calls } = await spentThisMonth(db, context.tenantId);
  const tools = await db.execute<{ tool: string; calls: string }>(sql`
    select t.tool, count(*)::text as calls
    from assistant_usage u, unnest(u.tool_names) as t(tool)
    where u.tenant_id = ${context.tenantId} and u.created_at >= ${monthStart(context.tenantId)}
    group by t.tool order by count(*) desc, t.tool`);
  const roles = await db
    .select({
      audience: assistantUsage.audience,
      n: sql<number>`count(*)::int`,
    })
    .from(assistantUsage)
    .where(
      and(
        eq(assistantUsage.tenantId, context.tenantId),
        eq(assistantUsage.step, "choose"),
        sql`${assistantUsage.status} <> 'blocked'`,
        sql`${assistantUsage.createdAt} >= ${monthStart(context.tenantId)}`,
      ),
    )
    .groupBy(assistantUsage.audience);
  const asked = (audience: RoleAudience) =>
    Number(roles.find((r) => r.audience === audience)?.n ?? 0);
  return {
    byAudience: { teacher: asked("teacher"), student: asked("student") },
    limitMicroUsd: budget?.limit ?? null,
    spentMicroUsd: spent,
    calls,
    byTool: tools.rows.map((r) => ({ tool: r.tool, calls: Number(r.calls) })),
  };
}

const budgetSchema = z.coerce
  .number("Enter an amount in US dollars.")
  .min(0, "The budget cannot be negative.")
  .max(1000, "Keep the monthly budget at or under 1,000 US dollars.");

/** Sets the monthly limit in US dollars (`assistant.manage`, every branch). Audited. 0 stops the assistant. */
export async function setAssistantBudget(
  db: Database,
  context: AccessContext,
  usd: unknown,
): Promise<void> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  const limit = Math.round(budgetSchema.parse(usd) * 1_000_000);
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ limit: assistantBudgets.monthlyLimitMicroUsd })
      .from(assistantBudgets)
      .where(eq(assistantBudgets.tenantId, context.tenantId))
      .for("update");
    await tx
      .insert(assistantBudgets)
      .values({
        tenantId: context.tenantId,
        monthlyLimitMicroUsd: limit,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: assistantBudgets.tenantId,
        set: { monthlyLimitMicroUsd: limit, updatedByUserId: context.userId },
      });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "assistant.budget_set",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: before ? { monthlyLimitMicroUsd: before.limit } : null,
      newValues: { monthlyLimitMicroUsd: limit },
      requestId: context.requestId ?? null,
    });
  });
}
