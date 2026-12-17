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
import {
  approveConcessionTx,
  canProposeConcession,
  closeConcessionTx,
  insertConcessionProposalTx,
  linkConcessionRequestTx,
  type ConcessionInput,
} from "@/modules/finance/concessions";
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
  fee_concession: async (tx, approver, request) => {
    await approveConcessionTx(tx, approver, request.resourceId, {
      requestId: request.id,
    });
  },
};

/** What rejecting or withdrawing a request does, for actions whose record waits in a "proposed" state. */
const CLOSERS: Partial<
  Record<
    ApprovalAction,
    (
      tx: DbTransaction,
      context: AccessContext,
      resourceId: string,
      status: "rejected" | "cancelled",
      note: string | null,
    ) => Promise<void>
  >
> = {
  fee_concession: (tx, context, resourceId, status, note) =>
    closeConcessionTx(tx, context, resourceId, status, note),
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
  /** Phase 43: requests worth at most this apply without approval (concessions only). */
  limitPaise: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .default(null),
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
        limitPaise: data.limitPaise,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [ap.tenantId, ap.action],
        set: {
          active: data.active,
          allowSelfApproval: data.allowSelfApproval,
          approverPermission: data.approverPermission,
          limitPaise: data.limitPaise,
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
      limitPaise: ap.limitPaise,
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
        limitPaise: null as number | null,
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
  else
    await CLOSERS[request.action]?.(
      tx,
      context,
      request.resourceId,
      "rejected",
      note,
    );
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
      .select({
        id: ar.id,
        status: ar.status,
        by: ar.requestedByUserId,
        action: ar.action,
        resourceId: ar.resourceId,
      })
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
    await CLOSERS[request.action]?.(
      tx,
      context,
      request.resourceId,
      "cancelled",
      null,
    );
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
      r.created_at, coalesce(fs.name, (
        select t.name || ': ' || s.full_name from fee_concessions c
        join fee_concession_types t on t.tenant_id = c.tenant_id and t.id = c.type_id
        join fee_accounts a on a.tenant_id = c.tenant_id and a.id = c.fee_account_id
        join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id
        join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
        where r.resource_type = 'fee_concession' and c.tenant_id = r.tenant_id and c.id = r.resource_id
      )) as resource_name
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

// ------------------------------------------------------- concessions

export type ConcessionProposalResult =
  | { status: "applied"; concessionId: string; requestId?: string }
  | { status: "pending"; concessionId: string; requestId: string };

/**
 * Proposes a concession and routes it (Phase 43, ADR-0051):
 * - no `fee_concession` policy: someone with `fees.configure` (the owner) grants it at once; anyone else's proposal
 *   waits for a holder of `approvals.decide`;
 * - a policy with a limit: a concession worth at most the limit a month applies at once;
 * - otherwise it waits for an approver, and applies at once only for an approver whom the policy lets approve their own.
 * An unapproved concession never reaches an invoice.
 */
export async function proposeConcession(
  db: Database,
  context: AccessContext,
  input: ConcessionInput,
): Promise<ConcessionProposalResult> {
  if (!canProposeConcession(context)) throw new AccessDeniedError();
  return db.transaction(async (tx) => {
    const proposal = await insertConcessionProposalTx(tx, context, input);
    const policy = await activePolicy(tx, context.tenantId, "fee_concession");
    const direct = policy
      ? policy.limitPaise !== null && proposal.worthPaise <= policy.limitPaise
      : can(context, "fees.configure");
    if (direct) {
      await approveConcessionTx(tx, context, proposal.id);
      return { status: "applied" as const, concessionId: proposal.id };
    }
    const [created] = await tx
      .insert(ar)
      .values({
        tenantId: context.tenantId,
        action: "fee_concession",
        resourceType: "fee_concession",
        resourceId: proposal.id,
        branchId: proposal.branchId,
        proposed: proposal.summary,
        previous: {},
        reason: noteSchema.parse(
          typeof input.reason === "string" ? input.reason : "",
        ),
        requestedByUserId: context.userId,
      })
      .returning({ id: ar.id });
    await linkConcessionRequestTx(tx, proposal.id, created!.id);
    await audit(tx, context, "requested", created!.id, {
      action: "fee_concession",
      resourceId: proposal.id,
    });
    const approver =
      policy !== null &&
      isPermissionKey(policy.approverPermission) &&
      can(context, policy.approverPermission);
    if (approver && policy!.allowSelfApproval) {
      await decideInTx(tx, context, created!.id, "approve", null, true);
      return {
        status: "applied" as const,
        concessionId: proposal.id,
        requestId: created!.id,
      };
    }
    return {
      status: "pending" as const,
      concessionId: proposal.id,
      requestId: created!.id,
    };
  });
}
