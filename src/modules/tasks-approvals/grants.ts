import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { MAX_GRANT_DAYS, TASK_RESOURCE_TYPES } from "@/lib/db/schema/tasks";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  isPermissionKey,
  PERMISSION_KEYS,
  type PermissionKey,
} from "@/modules/identity-access/permissions";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { assignableStaff } from "./tasks";

/**
 * Temporary permission grants (Phase 27A.2, ADR-0034, README §19.4). The owner (`roles.manage`) gives one staff member
 * one permission until a date at most 30 days ahead, optionally only on one record and for a task. The access context
 * reads live grants on every request, so revoking or expiry applies on the next request. Audited.
 */
const g = schema.permissionGrants;

/** Keys that change who has access are never lent out, and portals come only from roles. */
export const NON_GRANTABLE: ReadonlySet<PermissionKey> = new Set<PermissionKey>(
  [
    "roles.manage",
    "staff.manage",
    "portal.admin.access",
    "portal.parent.access",
    "portal.student.access",
  ],
);
export const GRANTABLE_PERMISSIONS = PERMISSION_KEYS.filter(
  (k) => !NON_GRANTABLE.has(k),
);

export class GrantError extends Error {
  constructor(
    readonly reason:
      "not_found" | "grantee" | "permission" | "resource" | "task" | "revoked",
  ) {
    super(`grant: ${reason}`);
    this.name = "GrantError";
  }
}

const grantSchema = z
  .object({
    membershipId: z.uuid("Choose who gets it."),
    permission: z.string().refine(isPermissionKey, "Choose a permission."),
    days: z.coerce
      .number()
      .int("Whole days only.")
      .min(1, "At least one day.")
      .max(MAX_GRANT_DAYS, `At most ${MAX_GRANT_DAYS} days.`),
    reason: z
      .string()
      .trim()
      .min(1, "Say why.")
      .max(300, "Keep the reason under 300 characters."),
    resourceType: z
      .union([z.enum(TASK_RESOURCE_TYPES), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
    resourceId: z
      .union([z.uuid("That record reference is not valid."), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
    taskId: z
      .union([z.uuid(), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
  })
  .refine((v) => (v.resourceType === null) === (v.resourceId === null), {
    message: "Give both the kind of record and the record, or neither.",
    path: ["resourceId"],
  });
export type GrantInput = z.input<typeof grantSchema>;

/**
 * The grant starts at the DATABASE's time, because access.ts compares it with the database's `now()`. With the app
 * server's own clock a new grant did not work until the database's clock had caught up. Whole milliseconds, rounded
 * down: the column keeps no more, and rounding up would again put the start in the future. `startsAt` is for tests.
 */
export async function grantPermission(
  db: Database,
  context: AccessContext,
  input: GrantInput,
  startsAt?: Date,
): Promise<{ id: string; expiresAt: Date }> {
  assertCan(context, "roles.manage");
  const data = grantSchema.parse(input);
  const permission = data.permission as PermissionKey;
  if (NON_GRANTABLE.has(permission)) throw new GrantError("permission");
  if (data.membershipId === context.membershipId)
    throw new GrantError("grantee");
  return db.transaction(async (tx) => {
    // Staff only (holds the admin portal through a role), never a guardian-only account.
    const staff = await assignableStaff(
      tx,
      context.tenantId,
      null,
      data.membershipId,
    );
    if (staff.length === 0) throw new GrantError("grantee");
    if (data.resourceType && data.resourceId) {
      const table = {
        student: "students",
        guardian: "guardians",
        payment: "payments",
        fee_invoice: "fee_invoices",
        fee_structure: "fee_structures",
      }[data.resourceType];
      const found = await tx.execute(
        sql`select 1 from ${sql.identifier(table)} where tenant_id = ${context.tenantId} and id = ${data.resourceId}`,
      );
      if (found.rows.length === 0) throw new GrantError("resource");
    }
    if (data.taskId) {
      const [task] = await tx
        .select({
          assignee: schema.tasks.assigneeMembershipId,
          status: schema.tasks.status,
        })
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.tenantId, context.tenantId),
            eq(schema.tasks.id, data.taskId),
          ),
        );
      if (
        !task ||
        task.assignee !== data.membershipId ||
        task.status === "closed" ||
        task.status === "cancelled"
      )
        throw new GrantError("task");
    }
    const [perm] = await tx
      .select({ id: schema.permissions.id })
      .from(schema.permissions)
      .where(eq(schema.permissions.key, permission));
    if (!perm) throw new GrantError("permission");
    const start = startsAt
      ? sql`${startsAt.toISOString()}::timestamptz`
      : sql`date_trunc('milliseconds', now())`;
    const [row] = await tx
      .insert(g)
      .values({
        tenantId: context.tenantId,
        membershipId: data.membershipId,
        permissionId: perm.id,
        resourceType: data.resourceType,
        resourceId: data.resourceId,
        taskId: data.taskId,
        reason: data.reason,
        startsAt: start,
        expiresAt: sql`${start} + make_interval(days => ${data.days}::int)`,
        grantedByUserId: context.userId,
      })
      .returning({ id: g.id, expiresAt: g.expiresAt });
    const { id, expiresAt } = row!;
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "permission_grant.created",
      resourceType: "permission_grant",
      resourceId: id,
      newValues: {
        membershipId: data.membershipId,
        permission,
        resource: data.resourceType
          ? `${data.resourceType}:${data.resourceId}`
          : null,
        taskId: data.taskId,
        expiresAt: expiresAt.toISOString(),
      },
      reason: data.reason,
    });
    return { id, expiresAt };
  });
}

/** Revokes a live grant (`roles.manage`); it stops applying on the grantee's next request. Audited. */
export async function revokeGrant(
  db: Database,
  context: AccessContext,
  grantId: string,
): Promise<void> {
  assertCan(context, "roles.manage");
  if (!z.uuid().safeParse(grantId).success) throw new GrantError("not_found");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: g.id, revokedAt: g.revokedAt })
      .from(g)
      .where(and(eq(g.tenantId, context.tenantId), eq(g.id, grantId)))
      .for("update");
    if (!row) throw new GrantError("not_found");
    if (row.revokedAt) throw new GrantError("revoked");
    await tx
      .update(g)
      .set({ revokedAt: new Date(), revokedByUserId: context.userId })
      .where(eq(g.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "permission_grant.revoked",
      resourceType: "permission_grant",
      resourceId: row.id,
    });
  });
}

/**
 * Revokes the live grants made for a task when it closes or is cancelled (called inside the task's transaction).
 * Audited per grant.
 */
export async function revokeGrantsForTask(
  tx: DbExecutor,
  context: AccessContext,
  taskId: string,
): Promise<number> {
  const revoked = await tx
    .update(g)
    .set({ revokedAt: new Date(), revokedByUserId: context.userId })
    .where(
      and(
        eq(g.tenantId, context.tenantId),
        eq(g.taskId, taskId),
        isNull(g.revokedAt),
      ),
    )
    .returning({ id: g.id });
  for (const r of revoked)
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "permission_grant.revoked",
      resourceType: "permission_grant",
      resourceId: r.id,
      reason: "task ended",
    });
  return revoked.length;
}

export type GrantView = {
  id: string;
  granteeName: string;
  membershipId: string;
  permission: string;
  resourceType: string | null;
  resourceId: string | null;
  taskId: string | null;
  reason: string;
  expiresAt: Date;
  revokedAt: Date | null;
  grantedByName: string;
  createdAt: Date;
  live: boolean;
};

/** Grants, live first then newest (`roles.manage`). */
export async function listGrants(
  db: Database,
  context: AccessContext,
  options: { taskId?: string } = {},
): Promise<GrantView[]> {
  assertCan(context, "roles.manage");
  const rows = await db.execute<Record<string, unknown>>(sql`
    select pg.id, u.name as grantee_name, pg.membership_id, p.key as permission, pg.resource_type, pg.resource_id,
      pg.task_id, pg.reason, pg.expires_at, pg.revoked_at, gu.name as granted_by_name, pg.created_at,
      (pg.revoked_at is null and pg.expires_at > now() and pg.starts_at <= now()) as live
    from permission_grants pg
    join permissions p on p.id = pg.permission_id
    join tenant_memberships m on m.tenant_id = pg.tenant_id and m.id = pg.membership_id
    join users u on u.id = m.user_id
    join users gu on gu.id = pg.granted_by_user_id
    where pg.tenant_id = ${context.tenantId}
      ${options.taskId && z.uuid().safeParse(options.taskId).success ? sql`and pg.task_id = ${options.taskId}` : sql``}
    order by live desc, pg.created_at desc
    limit 200`);
  return rows.rows.map((r) => ({
    id: r.id as string,
    granteeName: r.grantee_name as string,
    membershipId: r.membership_id as string,
    permission: r.permission as string,
    resourceType: (r.resource_type as string | null) ?? null,
    resourceId: (r.resource_id as string | null) ?? null,
    taskId: (r.task_id as string | null) ?? null,
    reason: r.reason as string,
    expiresAt: new Date(r.expires_at as string),
    revokedAt: r.revoked_at ? new Date(r.revoked_at as string) : null,
    grantedByName: r.granted_by_name as string,
    createdAt: new Date(r.created_at as string),
    live: r.live as boolean,
  }));
}
