import { eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { assistantBudgets } from "@/lib/db/schema/assistant";
import { textProviderFor } from "@/modules/service-accounts/providers";

/**
 * Whether any assistant can really answer for this institute (Phase 99, ADR-0060 point 16). `no_ai`: the server's AI
 * driver is off or the local mock, or the institute has no AI account that is switched on. `no_budget`: AI is there, but
 * the owner has set no monthly budget, or 0. The menu, the button and the page follow this; what a person may do does
 * not (that stays with their permissions). Read for every page, so connecting or switching off AI shows at once.
 */
export type AssistantReadiness = "ready" | "no_ai" | "no_budget";

export async function assistantReadiness(
  db: Database,
  tenantId: string,
): Promise<AssistantReadiness> {
  const { kind } = await textProviderFor(db, tenantId);
  if (kind === "off" || kind === "mock") return "no_ai";
  const [budget] = await db
    .select({ limit: assistantBudgets.monthlyLimitMicroUsd })
    .from(assistantBudgets)
    .where(eq(assistantBudgets.tenantId, tenantId));
  return budget && budget.limit > 0 ? "ready" : "no_budget";
}
