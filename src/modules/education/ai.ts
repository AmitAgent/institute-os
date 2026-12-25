import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  educationAiBudgets,
  educationAiUsage,
  type EducationAiPurpose,
} from "@/lib/db/schema/lessons";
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
 * The education AI budget and usage log (Phases 59 and 61, ADR-0064), kept apart from the assistant's and CarryON's
 * so the owner sees what AI help to teachers costs. Same safety as ADR-0036 and ADR-0056: under a lock on the budget
 * row, this month's spend plus the worst case of this call must fit, or the call is recorded as blocked and refused;
 * the worst case is reserved, then finished with the real cost. Nothing but counts and cost is stored. A refusal never
 * breaks the non-AI workflow: callers catch `EducationAiBudgetError` and the teacher carries on by hand.
 */
export type EducationAiErrorCode =
  "no_budget" | "over_budget" | "provider_off" | "provider_failed";

const REASONS: Record<EducationAiErrorCode, string> = {
  no_budget:
    "AI help has no budget yet. The owner can set one under Features. You can carry on by hand.",
  over_budget:
    "This month's AI budget is used up. You can carry on by hand; AI help returns next month or when the owner raises the budget.",
  provider_off: "AI is not set up on this server. You can carry on by hand.",
  provider_failed:
    "The AI service did not answer. Nothing was saved; try again in a minute or carry on by hand.",
};

export class EducationAiBudgetError extends Error {
  constructor(readonly code: EducationAiErrorCode) {
    super(REASONS[code]);
    this.name = "EducationAiBudgetError";
  }
}

const monthStart = (tenantId: string) =>
  sql`(SELECT date_trunc('month', now() AT TIME ZONE ${tenantSettings.timezone}) AT TIME ZONE ${tenantSettings.timezone} FROM ${tenantSettings} WHERE ${tenantSettings.tenantId} = ${tenantId})`;

const counted = sql<number>`coalesce(sum(CASE ${educationAiUsage.status} WHEN 'reserved' THEN ${educationAiUsage.reservedMicroUsd} WHEN 'blocked' THEN 0 ELSE ${educationAiUsage.costMicroUsd} END), 0)::bigint`;

async function spentThisMonth(db: DbExecutor, tenantId: string) {
  const [row] = await db
    .select({
      spent: counted,
      calls: sql<number>`count(*) filter (where ${educationAiUsage.status} <> 'blocked')::int`,
    })
    .from(educationAiUsage)
    .where(
      and(
        eq(educationAiUsage.tenantId, tenantId),
        sql`${educationAiUsage.createdAt} >= ${monthStart(tenantId)}`,
      ),
    );
  return { spent: Number(row?.spent ?? 0), calls: Number(row?.calls ?? 0) };
}

/** Calls the model once for this person and purpose, inside the education budget. */
export async function runEducationModel(
  db: Database,
  actor: Pick<AccessContext, "tenantId" | "userId">,
  purpose: EducationAiPurpose,
  request: TextRequest,
  given?: TextProvider,
): Promise<string> {
  const provider = given ?? (await textProviderFor(db, actor.tenantId));
  if (provider.kind === "off") throw new EducationAiBudgetError("provider_off");
  const worstCase = worstCaseMicroUsd(provider.pricing, request);
  const label = {
    tenantId: actor.tenantId,
    userId: actor.userId,
    purpose,
    provider: provider.kind,
    model: provider.model.slice(0, 100) || "unknown",
  };
  const reservation = await db.transaction(async (tx) => {
    const [budget] = await tx
      .select({ limit: educationAiBudgets.monthlyLimitMicroUsd })
      .from(educationAiBudgets)
      .where(eq(educationAiBudgets.tenantId, actor.tenantId))
      .for("update");
    if (!budget || budget.limit === 0) return { refused: "no_budget" as const };
    const { spent } = await spentThisMonth(tx, actor.tenantId);
    if (spent + worstCase > budget.limit) {
      await tx.insert(educationAiUsage).values({
        ...label,
        status: "blocked",
        reservedMicroUsd: worstCase,
        errorCode: "over_budget",
        completedAt: new Date(),
      });
      return { refused: "over_budget" as const };
    }
    const [row] = await tx
      .insert(educationAiUsage)
      .values({ ...label, status: "reserved", reservedMicroUsd: worstCase })
      .returning({ id: educationAiUsage.id });
    return { refused: null, usageId: row!.id };
  });
  if (reservation.refused)
    throw new EducationAiBudgetError(reservation.refused);

  let result: Awaited<ReturnType<TextProvider["generate"]>>;
  try {
    result = await provider.generate(request);
  } catch {
    result = { ok: false, code: "provider_crashed", retryable: true };
  }
  const finish = (values: Partial<typeof educationAiUsage.$inferInsert>) =>
    db
      .update(educationAiUsage)
      .set({ ...values, completedAt: new Date() })
      .where(
        and(
          eq(educationAiUsage.tenantId, actor.tenantId),
          eq(educationAiUsage.id, reservation.usageId),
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
    throw new EducationAiBudgetError("provider_failed");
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
  });
  return result.text;
}

export type EducationAiUsageSummary = {
  limitMicroUsd: number | null;
  spentMicroUsd: number;
  calls: number;
};

/** This month's limit, spend and calls (`features.manage`, every branch). */
export async function getEducationAiUsage(
  db: Database,
  context: AccessContext,
): Promise<EducationAiUsageSummary> {
  assertCanAcrossAllBranches(context, "features.manage");
  const [budget] = await db
    .select({ limit: educationAiBudgets.monthlyLimitMicroUsd })
    .from(educationAiBudgets)
    .where(eq(educationAiBudgets.tenantId, context.tenantId));
  const { spent, calls } = await spentThisMonth(db, context.tenantId);
  return { limitMicroUsd: budget?.limit ?? null, spentMicroUsd: spent, calls };
}

const budgetSchema = z.coerce
  .number("Enter an amount in US dollars.")
  .min(0, "The budget cannot be negative.")
  .max(1000, "Keep the monthly budget at or under 1,000 US dollars.");

/** Sets the monthly education AI limit in US dollars (`features.manage`, every branch). 0 stops AI help. Audited. */
export async function setEducationAiBudget(
  db: Database,
  context: AccessContext,
  usd: unknown,
): Promise<void> {
  assertCanAcrossAllBranches(context, "features.manage");
  const limit = Math.round(budgetSchema.parse(usd) * 1_000_000);
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ limit: educationAiBudgets.monthlyLimitMicroUsd })
      .from(educationAiBudgets)
      .where(eq(educationAiBudgets.tenantId, context.tenantId))
      .for("update");
    await tx
      .insert(educationAiBudgets)
      .values({
        tenantId: context.tenantId,
        monthlyLimitMicroUsd: limit,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: educationAiBudgets.tenantId,
        set: { monthlyLimitMicroUsd: limit, updatedByUserId: context.userId },
      });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "education_ai.budget_set",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: before ? { monthlyLimitMicroUsd: before.limit } : null,
      newValues: { monthlyLimitMicroUsd: limit },
      requestId: context.requestId ?? null,
    });
  });
}

/** The first JSON object in a model answer, or null. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Text from a model, made safe to store and show: no angle brackets, single spaces, bounded. */
export const cleanText = (max: number, min = 1) =>
  z
    .string()
    .transform((v) => v.replace(/[<>]/g, "").replace(/\s+/g, " ").trim())
    .pipe(z.string().min(min).max(max));
