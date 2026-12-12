import type { AccessContext } from "@/modules/identity-access/policy";

/** The audit fields every CarryON change shares. The institute and the actor always come from the access context. */
export const auditBase = (context: AccessContext) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  requestId: context.requestId ?? null,
});
