import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  TASK_PRIORITIES,
  TASK_RESOURCE_TYPES,
  type TaskPriority,
  type TaskResourceType,
  type TaskStatus,
} from "@/lib/db/schema/tasks";
import type { StorageAdapter } from "@/integrations/storage/types";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import { signedFileLink, storeFile } from "@/modules/files/files";
import { revokeGrantsForTask } from "./grants";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Tasks (Phase 27A.1, ADR-0034, README §19). Managers (`tasks.manage`) create, assign, review, reassign and cancel
 * tasks in their branches; the assignee starts and completes their own task with a note and evidence. Everything is
 * audited (resource `task`), which is the task's activity history. Closed and cancelled tasks are frozen (trigger).
 */
const t = schema.tasks;
const ta = schema.taskAttachments;

export class TaskError extends Error {
  constructor(
    readonly reason:
      "not_found" | "assignee" | "branch" | "resource" | "state" | "own_review",
  ) {
    super(`task: ${reason}`);
    this.name = "TaskError";
  }
}

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((v) => (v === "" ? null : v));

export const createTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Give the task a title.")
      .max(200, "Keep the title under 200 characters."),
    description: optionalText(
      4000,
      "Keep the description under 4,000 characters.",
    ),
    assigneeMembershipId: z.uuid("Choose who does it."),
    branchId: z
      .union([z.uuid(), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
    dueOn: z
      .union([z.iso.date("Enter a date."), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
    priority: z.enum(TASK_PRIORITIES),
    requiresReview: z.boolean(),
    resourceType: z
      .union([z.enum(TASK_RESOURCE_TYPES), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
    resourceId: z
      .union([z.uuid("That record reference is not valid."), z.literal("")])
      .transform((v) => (v === "" ? null : v)),
  })
  .refine((v) => (v.resourceType === null) === (v.resourceId === null), {
    message: "Give both the kind of record and the record, or neither.",
    path: ["resourceId"],
  });
export type CreateTaskInput = z.input<typeof createTaskSchema>;

/**
 * Staff who can be given a task: an active membership whose roles include the admin portal and, for a branch task,
 * who may work in that branch. Never a guardian-only account.
 */
export async function assignableStaff(
  db: DbExecutor,
  tenantId: string,
  branchId: string | null,
  membershipId?: string,
): Promise<{ membershipId: string; name: string }[]> {
  const rows = await db.execute<{ id: string; name: string }>(sql`
    select m.id, u.name
    from tenant_memberships m
    join users u on u.id = m.user_id
    where m.tenant_id = ${tenantId} and m.status = 'active'
      ${membershipId ? sql`and m.id = ${membershipId}` : sql``}
      and exists (
        select 1 from user_role_assignments ura
        join roles r on r.tenant_id = ura.tenant_id and r.id = ura.role_id and r.archived_at is null
        join role_permissions rp on rp.tenant_id = r.tenant_id and rp.role_id = r.id
        join permissions p on p.id = rp.permission_id and p.key = 'portal.admin.access'
        where ura.tenant_id = m.tenant_id and ura.membership_id = m.id)
      ${
        branchId
          ? sql`and (m.branch_scope = 'all' or exists (
              select 1 from branch_permissions bp
              where bp.tenant_id = m.tenant_id and bp.membership_id = m.id and bp.branch_id = ${branchId}))`
          : sql``
      }
    order by u.name`);
  return rows.rows.map((r) => ({ membershipId: r.id, name: r.name }));
}

/** The resource exists in this institute (and, for a branch-bound record, in the task's branch when one is set). */
async function resourceExists(
  db: DbExecutor,
  tenantId: string,
  type: TaskResourceType,
  id: string,
): Promise<boolean> {
  const table = {
    student: "students",
    guardian: "guardians",
    payment: "payments",
    fee_invoice: "fee_invoices",
    fee_structure: "fee_structures",
  }[type];
  const rows = await db.execute(
    sql`select 1 from ${sql.identifier(table)} where tenant_id = ${tenantId} and id = ${id}`,
  );
  return rows.rows.length > 0;
}

async function audit(
  db: DbExecutor,
  context: AccessContext,
  action: string,
  taskId: string,
  values?: Record<string, unknown>,
) {
  await writeAuditLog(db, {
    ...auditBase(context),
    action: `task.${action}`,
    resourceType: "task",
    resourceId: taskId,
    newValues: values ?? null,
  });
}

export async function createTask(
  db: Database,
  context: AccessContext,
  input: CreateTaskInput,
): Promise<{ id: string }> {
  assertCan(context, "tasks.manage");
  const data = createTaskSchema.parse(input);
  if (data.branchId && !canAccessBranch(context, data.branchId))
    throw new TaskError("branch");
  return db.transaction(async (tx) => {
    if (data.branchId) {
      const [branch] = await tx
        .select({ id: schema.branches.id })
        .from(schema.branches)
        .where(
          and(
            eq(schema.branches.tenantId, context.tenantId),
            eq(schema.branches.id, data.branchId),
          ),
        );
      if (!branch) throw new TaskError("branch");
    }
    const staff = await assignableStaff(
      tx,
      context.tenantId,
      data.branchId,
      data.assigneeMembershipId,
    );
    if (staff.length === 0) throw new TaskError("assignee");
    if (
      data.resourceType &&
      data.resourceId &&
      !(await resourceExists(
        tx,
        context.tenantId,
        data.resourceType,
        data.resourceId,
      ))
    )
      throw new TaskError("resource");
    const [row] = await tx
      .insert(t)
      .values({
        tenantId: context.tenantId,
        branchId: data.branchId,
        title: data.title,
        description: data.description,
        resourceType: data.resourceType,
        resourceId: data.resourceId,
        assigneeMembershipId: data.assigneeMembershipId,
        dueOn: data.dueOn,
        priority: data.priority,
        requiresReview: data.requiresReview,
        createdByUserId: context.userId,
      })
      .returning({ id: t.id });
    await audit(tx, context, "created", row!.id, {
      assigneeMembershipId: data.assigneeMembershipId,
      branchId: data.branchId,
      priority: data.priority,
      dueOn: data.dueOn,
      requiresReview: data.requiresReview,
      resource: data.resourceType
        ? `${data.resourceType}:${data.resourceId}`
        : null,
    });
    return row!;
  });
}

export type TaskView = {
  id: string;
  title: string;
  description: string | null;
  branchId: string | null;
  branchName: string | null;
  resourceType: TaskResourceType | null;
  resourceId: string | null;
  assigneeMembershipId: string;
  assigneeName: string;
  dueOn: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  requiresReview: boolean;
  completionNote: string | null;
  completedAt: Date | null;
  closedAt: Date | null;
  createdByUserId: string;
  createdByName: string;
  createdAt: Date;
};

/** Who may see a task: its assignee, its creator, or a manager who may work in its branch. */
function visibility(context: AccessContext): SQL {
  const mine = or(
    eq(t.assigneeMembershipId, context.membershipId),
    eq(t.createdByUserId, context.userId),
  )!;
  if (!can(context, "tasks.manage")) return mine;
  const scope = context.branchScope;
  if (scope.kind === "all") return sql`true`;
  const ids = [...scope.branchIds];
  return or(mine, ids.length > 0 ? inArray(t.branchId, ids) : sql`false`)!;
}

async function loadTasks(
  db: DbExecutor,
  context: AccessContext,
  where: SQL | undefined,
  limit = 200,
): Promise<TaskView[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select tasks.id, tasks.title, tasks.description, tasks.branch_id, b.name as branch_name, tasks.resource_type, tasks.resource_id,
      tasks.assignee_membership_id, au.name as assignee_name, tasks.due_on::text as due_on, tasks.priority, tasks.status,
      tasks.requires_review, tasks.completion_note, tasks.completed_at, tasks.closed_at, tasks.created_by_user_id,
      cu.name as created_by_name, tasks.created_at
    from tasks
    join tenant_memberships m on m.tenant_id = tasks.tenant_id and m.id = tasks.assignee_membership_id
    join users au on au.id = m.user_id
    join users cu on cu.id = tasks.created_by_user_id
    left join branches b on b.tenant_id = tasks.tenant_id and b.id = tasks.branch_id
    where tasks.tenant_id = ${context.tenantId} and ${visibility(context)} ${where ? sql`and ${where}` : sql``}
    order by (tasks.status in ('closed', 'cancelled')), tasks.due_on nulls last, tasks.created_at desc
    limit ${limit}`);
  return rows.rows.map((r) => ({
    id: r.id as string,
    title: r.title as string,
    description: (r.description as string | null) ?? null,
    branchId: (r.branch_id as string | null) ?? null,
    branchName: (r.branch_name as string | null) ?? null,
    resourceType: (r.resource_type as TaskResourceType | null) ?? null,
    resourceId: (r.resource_id as string | null) ?? null,
    assigneeMembershipId: r.assignee_membership_id as string,
    assigneeName: r.assignee_name as string,
    dueOn: (r.due_on as string | null) ?? null,
    priority: r.priority as TaskPriority,
    status: r.status as TaskStatus,
    requiresReview: r.requires_review as boolean,
    completionNote: (r.completion_note as string | null) ?? null,
    completedAt: r.completed_at ? new Date(r.completed_at as string) : null,
    closedAt: r.closed_at ? new Date(r.closed_at as string) : null,
    createdByUserId: r.created_by_user_id as string,
    createdByName: r.created_by_name as string,
    createdAt: new Date(r.created_at as string),
  }));
}

/** My tasks (assigned to me), or every task I may see. */
export function listTasks(
  db: Database,
  context: AccessContext,
  which: "mine" | "all" = "mine",
): Promise<TaskView[]> {
  assertCan(context, "portal.admin.access");
  return loadTasks(
    db,
    context,
    which === "mine"
      ? eq(t.assigneeMembershipId, context.membershipId)
      : undefined,
  );
}

export async function getTask(
  db: Database,
  context: AccessContext,
  taskId: string,
): Promise<TaskView | null> {
  assertCan(context, "portal.admin.access");
  if (!z.uuid().safeParse(taskId).success) return null;
  const [task] = await loadTasks(db, context, eq(t.id, taskId), 1);
  return task ?? null;
}

/** Locks a visible task for a change. */
async function lockTask(
  tx: DbExecutor,
  context: AccessContext,
  taskId: string,
) {
  if (!z.uuid().safeParse(taskId).success) throw new TaskError("not_found");
  const [task] = await loadTasks(tx, context, eq(t.id, taskId), 1);
  if (!task) throw new TaskError("not_found");
  await tx.execute(
    sql`select 1 from tasks where tenant_id = ${context.tenantId} and id = ${taskId} for update`,
  );
  // Re-read after the lock so the state is current.
  const [current] = await loadTasks(tx, context, eq(t.id, taskId), 1);
  return current!;
}

const isAssignee = (context: AccessContext, task: TaskView) =>
  task.assigneeMembershipId === context.membershipId;
const isManager = (context: AccessContext, task: TaskView) =>
  can(context, "tasks.manage") &&
  (task.branchId === null || canAccessBranch(context, task.branchId));

/** The assignee starts work. */
export async function startTask(
  db: Database,
  context: AccessContext,
  taskId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isAssignee(context, task)) throw new AccessDeniedError();
    if (task.status !== "open") throw new TaskError("state");
    await tx
      .update(t)
      .set({ status: "in_progress", updatedAt: new Date() })
      .where(and(eq(t.tenantId, context.tenantId), eq(t.id, task.id)));
    await audit(tx, context, "started", task.id);
  });
}

const noteSchema = z
  .string()
  .trim()
  .min(1, "Say what was done.")
  .max(2000, "Keep the note under 2,000 characters.");

/** The assignee finishes, with a note. Closed at once unless the task needs review. */
export async function completeTask(
  db: Database,
  context: AccessContext,
  taskId: string,
  note: string,
): Promise<{ status: TaskStatus }> {
  const completionNote = noteSchema.parse(note);
  return db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isAssignee(context, task)) throw new AccessDeniedError();
    if (task.status !== "open" && task.status !== "in_progress")
      throw new TaskError("state");
    const now = new Date();
    const status: TaskStatus = task.requiresReview ? "completed" : "closed";
    await tx
      .update(t)
      .set({
        status,
        completionNote,
        completedAt: now,
        closedAt: status === "closed" ? now : null,
        updatedAt: now,
      })
      .where(and(eq(t.tenantId, context.tenantId), eq(t.id, task.id)));
    await audit(tx, context, "completed", task.id, { status });
    if (status === "closed") await revokeGrantsForTask(tx, context, task.id);
    return { status };
  });
}

/**
 * A manager reviews completed work: accept (closed) or send it back (in progress, the note kept for the record in the
 * audit log). Nobody reviews a task assigned to themselves.
 */
export async function reviewTask(
  db: Database,
  context: AccessContext,
  taskId: string,
  decision: "accept" | "reopen",
  comment = "",
): Promise<void> {
  const reason = z
    .string()
    .trim()
    .max(1000, "Keep the comment under 1,000 characters.")
    .parse(comment);
  await db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isManager(context, task)) throw new AccessDeniedError();
    if (isAssignee(context, task)) throw new TaskError("own_review");
    if (task.status !== "completed") throw new TaskError("state");
    const now = new Date();
    await tx
      .update(t)
      .set(
        decision === "accept"
          ? {
              status: "closed",
              closedAt: now,
              reviewedByUserId: context.userId,
              updatedAt: now,
            }
          : {
              status: "in_progress",
              completionNote: null,
              completedAt: null,
              reviewedByUserId: context.userId,
              updatedAt: now,
            },
      )
      .where(and(eq(t.tenantId, context.tenantId), eq(t.id, task.id)));
    await audit(
      tx,
      context,
      decision === "accept" ? "accepted" : "reopened",
      task.id,
      {
        comment: reason || null,
        previousNote: decision === "reopen" ? task.completionNote : undefined,
      },
    );
    if (decision === "accept") await revokeGrantsForTask(tx, context, task.id);
  });
}

/** A manager cancels a task that is not closed yet. */
export async function cancelTask(
  db: Database,
  context: AccessContext,
  taskId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isManager(context, task)) throw new AccessDeniedError();
    if (task.status === "closed" || task.status === "cancelled")
      throw new TaskError("state");
    const now = new Date();
    await tx
      .update(t)
      .set({ status: "cancelled", closedAt: now, updatedAt: now })
      .where(and(eq(t.tenantId, context.tenantId), eq(t.id, task.id)));
    await audit(tx, context, "cancelled", task.id);
    await revokeGrantsForTask(tx, context, task.id);
  });
}

/** A manager gives an open or in-progress task to someone else (who must be able to work in its branch). */
export async function reassignTask(
  db: Database,
  context: AccessContext,
  taskId: string,
  assigneeMembershipId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isManager(context, task)) throw new AccessDeniedError();
    if (task.status !== "open" && task.status !== "in_progress")
      throw new TaskError("state");
    if (!z.uuid().safeParse(assigneeMembershipId).success)
      throw new TaskError("assignee");
    const staff = await assignableStaff(
      tx,
      context.tenantId,
      task.branchId,
      assigneeMembershipId,
    );
    if (staff.length === 0) throw new TaskError("assignee");
    await tx
      .update(t)
      .set({ assigneeMembershipId, status: "open", updatedAt: new Date() })
      .where(and(eq(t.tenantId, context.tenantId), eq(t.id, task.id)));
    await audit(tx, context, "reassigned", task.id, {
      from: task.assigneeMembershipId,
      to: assigneeMembershipId,
    });
  });
}

// ------------------------------------------------------------ attachments

/** The assignee or a manager adds evidence to a task that is not closed. Stored in private storage (Phase 23). */
export async function attachToTask(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  taskId: string,
  file: { name: string; bytes: Uint8Array },
): Promise<{ fileId: string }> {
  return db.transaction(async (tx) => {
    const task = await lockTask(tx, context, taskId);
    if (!isAssignee(context, task) && !isManager(context, task))
      throw new AccessDeniedError();
    if (task.status === "closed" || task.status === "cancelled")
      throw new TaskError("state");
    const stored = await storeFile(tx, storage, context, {
      purpose: "task",
      name: file.name,
      bytes: file.bytes,
    });
    await tx.insert(ta).values({
      tenantId: context.tenantId,
      taskId: task.id,
      fileId: stored.id,
      addedByUserId: context.userId,
    });
    await audit(tx, context, "file_attached", task.id, { fileId: stored.id });
    return { fileId: stored.id };
  });
}

export async function listTaskAttachments(
  db: Database,
  context: AccessContext,
  taskId: string,
) {
  const task = await getTask(db, context, taskId);
  if (!task) return [];
  const f = schema.storedFiles;
  return db
    .select({
      fileId: f.id,
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      createdAt: ta.createdAt,
    })
    .from(ta)
    .innerJoin(f, and(eq(f.tenantId, ta.tenantId), eq(f.id, ta.fileId)))
    .where(and(eq(ta.tenantId, context.tenantId), eq(ta.taskId, task.id)))
    .orderBy(ta.createdAt);
}

/** A short-lived link to a task's file, for anyone who may see the task. Audited by the files module. */
export async function taskFileLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  taskId: string,
  fileId: string,
): Promise<string | null> {
  const task = await getTask(db, context, taskId);
  if (!task || !z.uuid().safeParse(fileId).success) return null;
  const [link] = await db
    .select({ id: ta.id })
    .from(ta)
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(ta.taskId, task.id),
        eq(ta.fileId, fileId),
      ),
    );
  if (!link) return null;
  return signedFileLink(db, storage, context, fileId, "task");
}

/** The task's activity: its audit rows, oldest first. */
export async function taskHistory(
  db: Database,
  context: AccessContext,
  taskId: string,
) {
  const task = await getTask(db, context, taskId);
  if (!task) return [];
  const a = schema.auditLogs;
  const u = schema.users;
  return db
    .select({
      action: a.action,
      at: a.createdAt,
      actorName: u.name,
      values: a.newValues,
    })
    .from(a)
    .leftJoin(u, eq(u.id, a.actorUserId))
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        eq(a.resourceType, "task"),
        eq(a.resourceId, task.id),
      ),
    )
    .orderBy(a.createdAt, desc(a.id));
}
