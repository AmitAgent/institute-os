import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/** Actions that can require approval (Phase 27B). Added one by one in later phases. */
export const APPROVAL_ACTIONS = [
  "fee_structure.update",
  "fee_concession",
] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * An institute's rule that an action needs approval (Phase 27B, ADR-0034). No active policy: the action follows its
 * ordinary permission (for fee structures, the owner-only `fees.configure` of 15A.1). The approver is whoever holds
 * `approver_permission`; the requester may approve their own request only when `allow_self_approval` is set.
 */
export const approvalPolicies = pgTable(
  "approval_policies",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    action: text("action").$type<ApprovalAction>().notNull(),
    active: boolean("active").notNull().default(true),
    approverPermission: text("approver_permission")
      .notNull()
      .default("approvals.decide"),
    allowSelfApproval: boolean("allow_self_approval").notNull().default(false),
    /** Phase 43: requests worth at most this many paise apply without approval. Null: every request needs it. */
    limitPaise: bigint("limit_paise", { mode: "number" }),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("approval_policies_action_key").on(t.tenantId, t.action),
    check(
      "approval_policies_action_valid",
      sql`${t.action} IN ('fee_structure.update', 'fee_concession')`,
    ),
    check(
      "approval_policies_limit_valid",
      sql`${t.limitPaise} IS NULL OR ${t.limitPaise} BETWEEN 0 AND 1000000000`,
    ),
    check(
      "approval_policies_approver_valid",
      sql`${t.approverPermission} ~ '^[a-z_]+\\.[a-z_.]+$'`,
    ),
  ],
);

/**
 * One request to do an action that needs approval (Phase 27B). Holds the proposed change and what it replaces. Decided
 * once (approved, rejected) or cancelled by the requester; then frozen (trigger). One pending request per record.
 * The database refuses a decision by the requester unless it was recorded as self-approved under the policy.
 */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    action: text("action").$type<ApprovalAction>().notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    branchId: uuid("branch_id"),
    proposed: jsonb("proposed").$type<Record<string, unknown>>().notNull(),
    previous: jsonb("previous").$type<Record<string, unknown>>().notNull(),
    reason: text("reason"),
    status: text("status").$type<ApprovalStatus>().notNull().default("pending"),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    selfApproved: boolean("self_approved").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("approval_requests_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("approval_requests_one_pending_key")
      .on(t.tenantId, t.action, t.resourceId)
      .where(sql`${t.status} = 'pending'`),
    index("approval_requests_status_idx").on(t.tenantId, t.status, t.createdAt),
    foreignKey({
      name: "approval_requests_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "approval_requests_action_valid",
      sql`${t.action} IN ('fee_structure.update', 'fee_concession')`,
    ),
    check(
      "approval_requests_status_valid",
      sql`${t.status} IN ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check(
      "approval_requests_decided_valid",
      sql`(${t.status} = 'pending') = (${t.decidedAt} IS NULL) AND (${t.status} IN ('approved', 'rejected')) = (${t.decidedByUserId} IS NOT NULL)`,
    ),
    check(
      "approval_requests_not_self",
      sql`${t.decidedByUserId} IS NULL OR ${t.decidedByUserId} <> ${t.requestedByUserId} OR ${t.selfApproved}`,
    ),
    check(
      "approval_requests_notes_valid",
      sql`(${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 500) AND (${t.decisionNote} IS NULL OR char_length(${t.decisionNote}) BETWEEN 1 AND 500)`,
    ),
  ],
);

export type ApprovalPolicyRow = typeof approvalPolicies.$inferSelect;
export type ApprovalRequestRow = typeof approvalRequests.$inferSelect;
