import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn, tenants } from "./tenancy";

/**
 * Access tables (README §5, §33.2, ADR-0005).
 *
 * - `users` are global (Phase 05). `tenant_memberships` says which institute a user may act in.
 * - `permissions` is a GLOBAL catalogue of code-defined keys (no tenant_id, like `app_meta`). It is
 *   filled from `src/modules/identity-access/permissions.ts`, never edited by hand.
 * - `roles`, `role_permissions`, `user_role_assignments` and `audit_logs` are tenant-owned and follow
 *   the ADR-0002 pattern: `tenant_id`, `UNIQUE (tenant_id, id)` and composite foreign keys, so a row
 *   can never point at another tenant's role or membership.
 */

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const MEMBERSHIP_STATUSES = ["active", "revoked"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const tenantMemberships = pgTable(
  "tenant_memberships",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    status: text("status").notNull().default("active"),
    /**
     * `all` = every branch. `limited` = only the branches in `branch_permissions` (Phase 07, ADR-0006).
     * Fail closed: a limited membership with no listed branch can reach no branch data.
     */
    branchScope: text("branch_scope").notNull().default("all"),
    grantedByUserId: uuid("granted_by_user_id").references(() => users.id),
    revokedAt: timestamptz("revoked_at"),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("tenant_memberships_tenant_user_key").on(t.tenantId, t.userId),
    unique("tenant_memberships_tenant_id_id_key").on(t.tenantId, t.id),
    index("tenant_memberships_user_id_idx").on(t.userId),
    check(
      "tenant_memberships_status_valid",
      sql`${t.status} IN ('active', 'revoked')`,
    ),
    check(
      "tenant_memberships_branch_scope_valid",
      sql`${t.branchScope} IN ('all', 'limited')`,
    ),
    check(
      "tenant_memberships_revoked_consistent",
      sql`(${t.status} = 'active' AND ${t.revokedAt} IS NULL) OR (${t.status} = 'revoked' AND ${t.revokedAt} IS NOT NULL)`,
    ),
  ],
);

export const roles = pgTable(
  "roles",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Stable identifier inside the tenant, e.g. "owner", "teacher". */
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Set when the role was created from a code template. NULL for roles a tenant made itself. */
    templateKey: text("template_key"),
    /** Archived roles grant nothing. Assignments are kept for history. */
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("roles_tenant_key_key").on(t.tenantId, t.key),
    unique("roles_tenant_id_id_key").on(t.tenantId, t.id),
    check("roles_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check("roles_name_not_blank", sql`btrim(${t.name}) <> ''`),
  ],
);

export const permissions = pgTable(
  "permissions",
  {
    id: idColumn(),
    /** Code-defined key such as "fees.manage". */
    key: text("key").notNull(),
    module: text("module").notNull(),
    description: text("description").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("permissions_key_key").on(t.key),
    check(
      "permissions_key_format",
      sql`${t.key} ~ '^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$'`,
    ),
  ],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    tenantId: tenantIdColumn(),
    roleId: uuid("role_id").notNull(),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    primaryKey({
      name: "role_permissions_pkey",
      columns: [t.roleId, t.permissionId],
    }),
    foreignKey({
      name: "role_permissions_tenant_role_fk",
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    index("role_permissions_permission_id_idx").on(t.permissionId),
  ],
);

export const userRoleAssignments = pgTable(
  "user_role_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    membershipId: uuid("membership_id").notNull(),
    roleId: uuid("role_id").notNull(),
    assignedByUserId: uuid("assigned_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("user_role_assignments_membership_role_key").on(
      t.membershipId,
      t.roleId,
    ),
    foreignKey({
      name: "user_role_assignments_tenant_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    foreignKey({
      name: "user_role_assignments_tenant_role_fk",
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    index("user_role_assignments_role_id_idx").on(t.roleId),
  ],
);

export const AUDIT_SOURCES = ["app", "script"] as const;
export const AUDIT_OUTCOMES = ["success", "denied", "failure"] as const;

/**
 * Append-only activity log (README §5.6). A database trigger rejects UPDATE, DELETE and TRUNCATE,
 * so the application can only add rows. Never store passwords, tokens or unnecessary personal data here.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: idColumn(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    /** NULL when a setup script (not a signed-in person) made the change. */
    actorUserId: uuid("actor_user_id").references(() => users.id),
    source: text("source").notNull().default("app"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id").notNull(),
    outcome: text("outcome").notNull().default("success"),
    previousValues: jsonb("previous_values"),
    newValues: jsonb("new_values"),
    reason: text("reason"),
    requestId: text("request_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("audit_logs_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("audit_logs_resource_idx").on(
      t.tenantId,
      t.resourceType,
      t.resourceId,
    ),
    check("audit_logs_source_valid", sql`${t.source} IN ('app', 'script')`),
    check(
      "audit_logs_outcome_valid",
      sql`${t.outcome} IN ('success', 'denied', 'failure')`,
    ),
    check("audit_logs_action_not_blank", sql`btrim(${t.action}) <> ''`),
  ],
);
