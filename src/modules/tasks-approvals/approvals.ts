import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  APPROVAL_ACTIONS,
  type ApprovalAction,
  type ApprovalStatus,
} from "@/lib/db/schema/approvals";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  applyFeeStructureTerms,
  feeStructureTermsFor,
  parseFeeTerms,
  type FeeTerms,
} from "@/modules/finance/configuration";
import type { FeeStructureTermsInput } from "@/modules/finance/validators";
import { isPermissionKey } from "@/modules/identity-access/permissions";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  canOnResource,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { activePolicy } from "./policies";

/**
 * The approval engine (Phase 27B, ADR-0034). An institute turns on a policy per action; while it is on, the action is
 * requested, not done, and someone holding the policy's approver permission approves (which applies it) or rejects.
 * The requester never approves their own request unless the policy allows it (and the database checks that too).
 * Everything is audited: requested, approved, rejected, cancelled.
 *
 * First consumer: changing a fee structure (`fee_structure.update`). Without a policy the owner-only rule of 15A.1
 * applies unchanged.
 */
const ar = schema.approvalRequests;
const ap = schema.approvalPolicies;

export class ApprovalError extends Error {
  constructor(
    readonly reason:
      "not_found" | "state" | "self" | "pending_exists" | "no_policy",
  ) {
    super(`approval: ${reason}`);
    this.name = "ApprovalError";
  }
}

/** What approving a request does, per action. Runs inside the decision's transaction, as the approver. */
const APPLIERS: Record<
  ApprovalAction,
  (
    tx: DbTransaction,
    approver: AccessContext,
    request: {
      id: string;
      resourceId: string;
      proposed: Record<string, unknown>;
    },
  ) => Promise<void>
> = {
  "fee_structure.update": async (tx, approver, request) => {
    await applyFeeStructureTerms(
      tx,
      approver,
      request.resourceId,
      request.proposed as FeeTerms,
      { requestId: request.id },
    );
  },
};

// ---------------------------------------------------------------- policies

const policySchema = z.object({
  action: z.enum(APPROVAL_ACTIONS),
  active: z.boolean(),
  allowSelfApproval: z.boolean(),
  approverPermission: z
    .string()
    .refine(isPermissionKey, "Choose a permission.")
    .default("approvals.decide"),
});

/** Turns a policy on or off and sets who approves (`approvals.manage`, owner). Audited. */
export async function saveApprovalPolicy(
  db: Database,
  context: AccessContext,
  input: z.input<typeof policySchema>,
): Promise<void> {
  assertCan(context, "approvals.manage");
  const data = policySchema.parse(input);
  await db.transaction(async (tx) => {
    await tx
      .insert(ap)
      .values({
        tenantId: context.tenantId,
        action: data.action,
        active: data.active,
        allowSelfApproval: data.allowSelfApproval,
        approverPermission: data.approverPermission,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [ap.tenantId, ap.action],
        set: {
          active: data.active,
          allowSelfApproval: data.allowSelfApproval,
          approverPermission: data.approverPermission,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "approval_policy.saved",
      resourceType: "tenant",
      resourceId: context.tenantId,
      newValues: data,
    });
  });
}

export async function listApprovalPolicies(
  db: Database,
  context: AccessContext,
) {
  assertCan(context, "approvals.decide");
  const rows = await db
    .select({
      action: ap.action,
      active: ap.active,
      allowSelfApproval: ap.allowSelfApproval,
      approverPermission: ap.approverPermission,
    })
    .from(ap)
    .where(eq(ap.tenantId, context.tenantId));
  return APPROVAL_ACTIONS.map(
    (action) =>
      rows.find((r) => r.action === action) ?? {
        action,
        active: false,
        allowSelfApproval: false,
        approverPermission: "approvals.decide",
      },
  );
}

// ---------------------------------------------------------------- requests

async function audit(
  tx: DbTransaction,
  context: AccessContext,
  action: string,
  requestId: string,
  values?: Record<string, unknown>,
  reason?: string | null,
) {
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: `approval.${action}`,
    resourceType: "approval_request",
    resourceId: requestId,
    newValues: values ?? null,
    reason: reason ?? null,
  });
}

async function decideInTx(
  tx: DbTransaction,
  context: AccessContext,
  requestId: string,
  decision: "approve" | "reject",
  note: string | null,
  selfApproved = false,
) {
  const [request] = await tx
    .select()
    .from(ar)
    .where(and(eq(ar.tenantId, context.tenantId), eq(ar.id, requestId)))
    .for("update");
  if (
    !request ||
    (request.branchId && !canAccessBranch(context, request.branchId))
  )
    throw new ApprovalError("not_found");
  if (request.status !== "pending") throw new ApprovalError("state");
  const policy = await activePolicy(tx, context.tenantId, request.action);
  const approverPermission = policy?.approverPermission ?? "approvals.decide";
  if (!isPermissionKey(approverPermission) || !can(context, approverPermission))
    throw new AccessDeniedError();
  const own = request.requestedByUserId === context.userId;
  if (own && !(policy?.allowSelfApproval ?? false))
    throw new ApprovalError("self");
  if (decision === "approve")
    await APPLIERS[request.action](tx, context, {
      id: request.id,
      resourceId: request.resourceId,
      proposed: request.proposed,
    });
  const now = new Date();
  await tx
    .update(ar)
    .set({
      status: decision === "approve" ? "approved" : "rejected",
      decidedByUserId: context.userId,
      decidedAt: now,
      decisionNote: note,
      selfApproved: own || selfApproved,
      updatedAt: now,
    })
    .where(eq(ar.id, request.id));
  await audit(
    tx,
    context,
    decision === "approve" ? "approved" : "rejected",
    request.id,
    {
      action: request.action,
      resourceId: request.resourceId,
      selfApproved: own,
    },
    note,
  );
}

const noteSchema = z
  .string()
  .trim()
  .max(500, "Keep the note under 500 characters.")
  .transform((v) => (v === "" ? null : v));

/** Approves (and applies) or rejects a pending request. */
export async function decideApproval(
  db: Database,
  context: AccessContext,
  requestId: string,
  decision: "approve" | "reject",
  note = "",
): Promise<void> {
  if (!z.uuid().safeParse(requestId).success)
    throw new ApprovalError("not_found");
  const text = noteSchema.parse(note);
  await db.transaction((tx) =>
    decideInTx(tx, context, requestId, decision, text),
  );
}

/** The requester withdraws a pending request. */
export async function cancelApproval(
  db: Database,
  context: AccessContext,
  requestId: string,
): Promise<void> {
  if (!z.uuid().safeParse(requestId).success)
    throw new ApprovalError("not_found");
  await db.transaction(async (tx) => {
    const [request] = await tx
      .select({ id: ar.id, status: ar.status, by: ar.requestedByUserId })
      .from(ar)
      .where(and(eq(ar.tenantId, context.tenantId), eq(ar.id, requestId)))
      .for("update");
    if (!request || request.by !== context.userId)
      throw new ApprovalError("not_found");
    if (request.status !== "pending") throw new ApprovalError("state");
    const now = new Date();
    await tx
      .update(ar)
      .set({ status: "cancelled", decidedAt: now, updatedAt: now })
      .where(eq(ar.id, request.id));
    await audit(tx, context, "cancelled", request.id);
  });
}

export type ApprovalView = {
  id: string;
  action: ApprovalAction;
  resourceType: string;
  resourceId: string;
  resourceName: string | null;
  proposed: Record<string, unknown>;
  previous: Record<string, unknown>;
  reason: string | null;
  status: ApprovalStatus;
  requestedByUserId: string;
  requestedByName: string;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
};

/**
 * Requests I may see: everything in my branches if I may approve (`approvals.decide`), otherwise my own. Newest
 * first; pending first.
 */
export async function listApprovals(
  db: Database,
  context: AccessContext,
  options: { status?: ApprovalStatus; resourceId?: string } = {},
): Promise<ApprovalView[]> {
  const decider = can(context, "approvals.decide");
  const scope = context.branchScope;
  const branchFilter =
    !decider || scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`r.branch_id is null`
        : sql`(r.branch_id is null or r.branch_id in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )}))`;
  const rows = await db.execute<Record<string, unknown>>(sql`
    select r.id, r.action, r.resource_type, r.resource_id, r.proposed, r.previous, r.reason, r.status,
      r.requested_by_user_id, ru.name as requested_by_name, du.name as decided_by_name, r.decided_at, r.decision_note,
      r.created_at, fs.name as resource_name
    from approval_requests r
    join users ru on ru.id = r.requested_by_user_id
    left join users du on du.id = r.decided_by_user_id
    left join fee_structures fs on r.resource_type = 'fee_structure' and fs.tenant_id = r.tenant_id and fs.id = r.resource_id
    where r.tenant_id = ${context.tenantId}
      and ${decider ? branchFilter : sql`r.requested_by_user_id = ${context.userId}`}
      ${options.status ? sql`and r.status = ${options.status}` : sql``}
      ${options.resourceId && z.uuid().safeParse(options.resourceId).success ? sql`and r.resource_id = ${options.resourceId}` : sql``}
    order by (r.status = 'pending') desc, r.created_at desc
    limit 200`);
  return rows.rows.map((r) => ({
    id: r.id as string,
    action: r.action as ApprovalAction,
    resourceType: r.resource_type as string,
    resourceId: r.resource_id as string,
    resourceName: (r.resource_name as string | null) ?? null,
    proposed: r.proposed as Record<string, unknown>,
    previous: r.previous as Record<string, unknown>,
    reason: (r.reason as string | null) ?? null,
    status: r.status as ApprovalStatus,
    requestedByUserId: r.requested_by_user_id as string,
    requestedByName: r.requested_by_name as string,
    decidedByName: (r.decided_by_name as string | null) ?? null,
    decidedAt: r.decided_at ? new Date(r.decided_at as string) : null,
    decisionNote: (r.decision_note as string | null) ?? null,
    createdAt: new Date(r.created_at as string),
  }));
}

// ------------------------------------------------------- fee structures

export type FeeChangeResult =
  | { status: "applied"; change: "updated" | "none"; requestId?: string }
  | { status: "pending"; requestId: string }
  | { status: "none" };

/**
 * Changes a fee structure's terms, following the institute's policy (Phase 27B):
 * - no policy: the owner-only rule (`fees.configure`), applied at once;
 * - a policy: a request from someone with `fees.configure` or `fees.propose` (or a temporary grant of either on this
 *   structure). Applied at once only if the requester is also an approver and the policy allows self-approval;
 *   otherwise it waits, and the structure does not change until someone else approves.
 */
export async function changeFeeStructure(
  db: Database,
  context: AccessContext,
  structureId: string,
  input: FeeStructureTermsInput & { reason?: string },
): Promise<FeeChangeResult> {
  const proposed = parseFeeTerms(input);
  const reason = noteSchema.parse(input.reason ?? "");
  return db.transaction(async (tx) => {
    const policy = await activePolicy(
      tx,
      context.tenantId,
      "fee_structure.update",
    );
    if (!policy) {
      assertCan(context, "fees.configure");
      const current = await feeStructureTermsFor(tx, context, structureId);
      const result = await applyFeeStructureTerms(
        tx,
        context,
        current.id,
        proposed,
      );
      return { status: "applied" as const, change: result.change };
    }
    const allowed = ["fees.configure", "fees.propose"] as const;
    if (
      !allowed.some((key) =>
        canOnResource(context, key, "fee_structure", structureId),
      )
    )
      throw new AccessDeniedError();
    const current = await feeStructureTermsFor(tx, context, structureId);
    const changed = (Object.keys(proposed) as (keyof FeeTerms)[]).some(
      (k) => proposed[k] !== current.terms[k],
    );
    if (!changed) return { status: "none" as const };
    const [created] = await tx
      .insert(ar)
      .values({
        tenantId: context.tenantId,
        action: "fee_structure.update",
        resourceType: "fee_structure",
        resourceId: current.id,
        branchId: current.branchId,
        proposed,
        previous: current.terms,
        reason,
        requestedByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: ar.id });
    if (!created) throw new ApprovalError("pending_exists");
    await audit(
      tx,
      context,
      "requested",
      created.id,
      {
        action: "fee_structure.update",
        resourceId: current.id,
        proposed,
      },
      reason,
    );
    const approver =
      isPermissionKey(policy.approverPermission) &&
      can(context, policy.approverPermission);
    if (approver && policy.allowSelfApproval) {
      await decideInTx(tx, context, created.id, "approve", null, true);
      return {
        status: "applied" as const,
        change: "updated" as const,
        requestId: created.id,
      };
    }
    return { status: "pending" as const, requestId: created.id };
  });
}
