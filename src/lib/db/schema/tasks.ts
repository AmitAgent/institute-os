import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { permissions, tenantMemberships } from "./access";
import { storedFiles } from "./files";
import { users } from "./identity";
import { branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const TASK_STATUSES = [
  "open",
  "in_progress",
  "completed",
  "closed",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
/** What a task may point at (README §19.3 "module/resource reference"). */
export const TASK_RESOURCE_TYPES = [
  "student",
  "guardian",
  "payment",
  "fee_invoice",
  "fee_structure",
] as const;
export type TaskResourceType = (typeof TASK_RESOURCE_TYPES)[number];

/**
 * A delegated piece of work (Phase 27A.1, ADR-0034, README §19). Assigned to a staff membership, optionally in a branch
 * and about one record. Flow: open → in progress → completed (with a note) → closed, or straight to closed when no
 * review is required; cancelled at any point before closing. Closed and cancelled tasks never change; none is deleted.
 * Activity history is the audit log (resource `task`).
 */
export const tasks = pgTable(
  "tasks",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id"),
    title: text("title").notNull(),
    description: text("description"),
    resourceType: text("resource_type").$type<TaskResourceType>(),
    resourceId: uuid("resource_id"),
    assigneeMembershipId: uuid("assignee_membership_id").notNull(),
    dueOn: date("due_on", { mode: "string" }),
    priority: text("priority")
      .$type<TaskPriority>()
      .notNull()
      .default("normal"),
    status: text("status").$type<TaskStatus>().notNull().default("open"),
    requiresReview: boolean("requires_review").notNull().default(false),
    completionNote: text("completion_note"),
    completedAt: timestamptz("completed_at"),
    closedAt: timestamptz("closed_at"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("tasks_tenant_id_id_key").on(t.tenantId, t.id),
    index("tasks_assignee_idx").on(
      t.tenantId,
      t.assigneeMembershipId,
      t.status,
    ),
    index("tasks_status_idx").on(t.tenantId, t.status, t.dueOn),
    foreignKey({
      name: "tasks_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "tasks_assignee_fk",
      columns: [t.tenantId, t.assigneeMembershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    check(
      "tasks_title_valid",
      sql`char_length(btrim(${t.title})) BETWEEN 1 AND 200`,
    ),
    check(
      "tasks_description_valid",
      sql`${t.description} IS NULL OR char_length(${t.description}) BETWEEN 1 AND 4000`,
    ),
    check(
      "tasks_resource_valid",
      sql`(${t.resourceType} IS NULL) = (${t.resourceId} IS NULL) AND (${t.resourceType} IS NULL OR ${t.resourceType} IN ('student', 'guardian', 'payment', 'fee_invoice', 'fee_structure'))`,
    ),
    check(
      "tasks_priority_valid",
      sql`${t.priority} IN ('low', 'normal', 'high', 'urgent')`,
    ),
    check(
      "tasks_status_valid",
      sql`${t.status} IN ('open', 'in_progress', 'completed', 'closed', 'cancelled')`,
    ),
    check(
      "tasks_completion_valid",
      sql`(${t.completionNote} IS NULL OR char_length(${t.completionNote}) BETWEEN 1 AND 2000) AND ((${t.status} IN ('completed', 'closed')) = (${t.completedAt} IS NOT NULL AND ${t.completionNote} IS NOT NULL) OR ${t.status} = 'cancelled')`,
    ),
    check(
      "tasks_closed_valid",
      sql`(${t.status} IN ('closed', 'cancelled')) = (${t.closedAt} IS NOT NULL)`,
    ),
  ],
);

/** Evidence attached to a task (Phase 27A.1): files kept in the Phase 23 private storage. */
export const taskAttachments = pgTable(
  "task_attachments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    taskId: uuid("task_id").notNull(),
    fileId: uuid("file_id").notNull(),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("task_attachments_file_key").on(t.tenantId, t.fileId),
    index("task_attachments_task_idx").on(t.tenantId, t.taskId),
    foreignKey({
      name: "task_attachments_task_fk",
      columns: [t.tenantId, t.taskId],
      foreignColumns: [tasks.tenantId, tasks.id],
    }),
    foreignKey({
      name: "task_attachments_file_fk",
      columns: [t.tenantId, t.fileId],
      foreignColumns: [storedFiles.tenantId, storedFiles.id],
    }),
  ],
);

export type TaskRow = typeof tasks.$inferSelect;

/** Longest a temporary grant may run (README §19.4: "only for the required duration"). */
export const MAX_GRANT_DAYS = 30;
export const GRANT_RESOURCE_TYPES = TASK_RESOURCE_TYPES;

/**
 * A temporary permission grant (Phase 27A.2, ADR-0034): one permission for one staff membership until it expires,
 * optionally only on one record, optionally for a task. Read on every request with expiry and revocation checked, so
 * revoking applies on the next request. Never deleted: revoking sets `revoked_at` once (trigger).
 */
export const permissionGrants = pgTable(
  "permission_grants",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    membershipId: uuid("membership_id").notNull(),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id),
    resourceType: text("resource_type").$type<TaskResourceType>(),
    resourceId: uuid("resource_id"),
    taskId: uuid("task_id"),
    reason: text("reason").notNull(),
    startsAt: timestamptz("starts_at").notNull().defaultNow(),
    expiresAt: timestamptz("expires_at").notNull(),
    grantedByUserId: uuid("granted_by_user_id")
      .notNull()
      .references(() => users.id),
    revokedAt: timestamptz("revoked_at"),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("permission_grants_tenant_id_id_key").on(t.tenantId, t.id),
    index("permission_grants_live_idx")
      .on(t.tenantId, t.membershipId, t.expiresAt)
      .where(sql`${t.revokedAt} IS NULL`),
    index("permission_grants_task_idx").on(t.tenantId, t.taskId),
    foreignKey({
      name: "permission_grants_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    foreignKey({
      name: "permission_grants_task_fk",
      columns: [t.tenantId, t.taskId],
      foreignColumns: [tasks.tenantId, tasks.id],
    }),
    check(
      "permission_grants_resource_valid",
      sql`(${t.resourceType} IS NULL) = (${t.resourceId} IS NULL) AND (${t.resourceType} IS NULL OR ${t.resourceType} IN ('student', 'guardian', 'payment', 'fee_invoice', 'fee_structure'))`,
    ),
    check(
      "permission_grants_reason_valid",
      sql`char_length(btrim(${t.reason})) BETWEEN 1 AND 300`,
    ),
    check(
      "permission_grants_window_valid",
      sql`${t.expiresAt} > ${t.startsAt} AND ${t.expiresAt} <= ${t.startsAt} + interval '30 days'`,
    ),
    check(
      "permission_grants_revoked_valid",
      sql`(${t.revokedAt} IS NULL) = (${t.revokedByUserId} IS NULL)`,
    ),
  ],
);

export type PermissionGrantRow = typeof permissionGrants.$inferSelect;
