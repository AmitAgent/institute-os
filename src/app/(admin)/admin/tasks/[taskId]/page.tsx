import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AttachTaskFileForm,
  CompleteTaskForm,
  ReassignTaskForm,
  ReviewTaskForm,
  TaskButton,
} from "@/components/tasks/task-forms";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { can, canAccessBranch } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import {
  assignableStaff,
  getTask,
  listTaskAttachments,
  taskHistory,
} from "@/modules/tasks-approvals/tasks";
import { requireTenant } from "@/modules/tenancy/current";
import {
  attachTaskFileAction,
  cancelTaskAction,
  completeTaskAction,
  reassignTaskAction,
  reviewTaskAction,
  startTaskAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.tasks;

const recordHref = (type: string, id: string) =>
  ({
    student: `/admin/students/${id}`,
    guardian: `/admin/guardians/${id}`,
    payment: `/admin/fees/payments/${id}`,
    fee_invoice: `/admin/fees/invoices/${id}`,
    fee_structure: `/admin/fees/structures/${id}`,
  })[type] ?? null;

/** One task (Phase 27A.1): details, the next step for whoever is looking, evidence and activity. */
export default async function TaskPage({
  params,
}: {
  params: Promise<{ taskId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const timeZone = (await requireTenant()).settings.timezone;
  const { taskId } = await params;
  const db = getDb();
  const task = await getTask(db, access, taskId);
  if (!task) notFound();
  const [files, history] = await Promise.all([
    listTaskAttachments(db, access, task.id),
    taskHistory(db, access, task.id),
  ]);
  const isAssignee = task.assigneeMembershipId === access.membershipId;
  const isManager =
    can(access, "tasks.manage") &&
    (task.branchId === null || canAccessBranch(access, task.branchId));
  const live = task.status !== "closed" && task.status !== "cancelled";
  const staff =
    isManager && (task.status === "open" || task.status === "in_progress")
      ? (await assignableStaff(db, access.tenantId, task.branchId)).filter(
          (s) => s.membershipId !== task.assigneeMembershipId,
        )
      : [];
  const record =
    task.resourceType && task.resourceId
      ? recordHref(task.resourceType, task.resourceId)
      : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/tasks", label: m.backToTasks }}
        title={task.title}
        description={m.assignedBy
          .replace("{name}", task.createdByName)
          .replace("{date}", formatDate(task.createdAt, timeZone))}
      />
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">
        <dt className="font-medium">{m.colStatus}</dt>
        <dd>{m.statuses[task.status]}</dd>
        <dt className="font-medium">{m.colAssignee}</dt>
        <dd>{task.assigneeName}</dd>
        <dt className="font-medium">{m.colDue}</dt>
        <dd>{task.dueOn ? formatDay(task.dueOn) : "—"}</dd>
        <dt className="font-medium">{m.fieldPriority}</dt>
        <dd>{m.priorities[task.priority]}</dd>
        <dt className="font-medium">{m.branchLabel}</dt>
        <dd>{task.branchName ?? m.anyBranch}</dd>
        {task.resourceType ? (
          <>
            <dt className="font-medium">{m.recordLabel}</dt>
            <dd>
              {m.resourceTypes[task.resourceType]}
              {record ? (
                <>
                  {" · "}
                  <Link href={record} className="underline">
                    {m.openRecord}
                  </Link>
                </>
              ) : null}
            </dd>
          </>
        ) : null}
        {task.description ? (
          <>
            <dt className="font-medium">{m.fieldDescription}</dt>
            <dd className="whitespace-pre-line">{task.description}</dd>
          </>
        ) : null}
        {task.completionNote ? (
          <>
            <dt className="font-medium">{m.noteLabel}</dt>
            <dd className="whitespace-pre-line">{task.completionNote}</dd>
          </>
        ) : null}
      </dl>

      {isAssignee && task.status === "open" ? (
        <TaskButton
          action={startTaskAction}
          taskId={task.id}
          label={m.start}
          pending={m.starting}
        />
      ) : null}
      {isAssignee &&
      (task.status === "open" || task.status === "in_progress") ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.completeHeading}</h2>
          <CompleteTaskForm action={completeTaskAction} taskId={task.id} />
        </section>
      ) : null}
      {isManager && !isAssignee && task.status === "completed" ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.reviewHeading}</h2>
          <ReviewTaskForm
            action={reviewTaskAction}
            taskId={task.id}
            decision="accept"
          />
          <ReviewTaskForm
            action={reviewTaskAction}
            taskId={task.id}
            decision="reopen"
          />
        </section>
      ) : null}

      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.attachHeading}</h2>
        {files.length === 0 ? (
          <p className="text-ink-muted">{m.noFiles}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {files.map((f) => (
              <li key={f.fileId}>
                <a
                  href={`/admin/tasks/${task.id}/files/${f.fileId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {f.fileName}
                </a>
              </li>
            ))}
          </ul>
        )}
        {live && (isAssignee || isManager) ? (
          <AttachTaskFileForm action={attachTaskFileAction} taskId={task.id} />
        ) : null}
      </section>

      {staff.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.reassignHeading}</h2>
          <ReassignTaskForm
            action={reassignTaskAction}
            taskId={task.id}
            staff={staff.map((s) => ({ value: s.membershipId, label: s.name }))}
          />
        </section>
      ) : null}
      {isManager && live ? (
        <TaskButton
          action={cancelTaskAction}
          taskId={task.id}
          label={m.cancel}
          pending={m.cancelling}
          variant="danger"
        />
      ) : null}

      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.historyHeading}</h2>
        <Table
          caption={m.historyHeading}
          headers={["", ""]}
          emptyTitle=""
          rows={history.map((h) => [
            formatDate(h.at, timeZone),
            `${h.actorName ?? ""} · ${h.action.replace("task.", "").replace("_", " ")}`,
          ])}
        />
      </section>
    </div>
  );
}
