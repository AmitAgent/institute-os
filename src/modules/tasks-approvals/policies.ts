import { and, eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { ApprovalAction } from "@/lib/db/schema/approvals";
import type { DbExecutor } from "@/modules/audit";

/**
 * The institute's active approval policy for an action, or null (Phase 27B, ADR-0034). No permission check and no
 * imports from the modules that consume it, so they can ask "does this need approval?" without a cycle.
 */
export async function activePolicy(
  db: DbExecutor,
  tenantId: string,
  action: ApprovalAction,
): Promise<{
  approverPermission: string;
  allowSelfApproval: boolean;
  limitPaise: number | null;
} | null> {
  const p = schema.approvalPolicies;
  const [row] = await db
    .select({
      approverPermission: p.approverPermission,
      allowSelfApproval: p.allowSelfApproval,
      limitPaise: p.limitPaise,
    })
    .from(p)
    .where(
      and(eq(p.tenantId, tenantId), eq(p.action, action), eq(p.active, true)),
    );
  return row ?? null;
}

export class ApprovalRequiredError extends Error {
  constructor() {
    super(
      "This change needs approval. Send it for approval instead; it applies once someone approves it.",
    );
    this.name = "ApprovalRequiredError";
  }
}
