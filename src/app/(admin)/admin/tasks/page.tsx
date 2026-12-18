import Link from "next/link";
import { CreateTaskForm } from "@/components/tasks/task-forms";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { prefillDate, prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation/service";
import { formatDay } from "@/modules/finance/format";
import {
  assignableStaff,
  listTasks,
  type TaskView,
} from "@/modules/tasks-approvals/tasks";
import { createTaskAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.tasks;

function TaskTable({ tasks, caption }: { tasks: TaskView[]; caption: string }) {
  return (
    <Table
      caption={caption}
      headers={[m.colTask, m.colAssignee, m.colDue, m.colStatus]}
      emptyTitle={m.noTasks}
      rows={tasks.map((t) => [
        <Link
          key="t"
          href={`/admin/tasks/${t.id}`}
          className="inline-flex min-h-11 items-center underline"
        >
          {t.title}
        </Link>,
        t.assigneeName,
        t.dueOn ? formatDay(t.dueOn) : "—",
        <span key="s" className="flex flex-col">
          <span>{m.statuses[t.status]}</span>
          {t.priority === "high" || t.priority === "urgent" ? (
            <span className="text-xs font-semibold text-amber-900">
              {m.priorities[t.priority]}
            </span>
          ) : null}
        </span>,
      ])}
    />
  );
}

/** Tasks (Phase 27A.1): my tasks for everyone; all tasks in my branches and a new-task form for managers. */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const canManage = can(access, "tasks.manage");
  const mine = await listTasks(db, access, "mine");
  const all = canManage ? await listTasks(db, access, "all") : [];
  const staff = canManage
    ? await assignableStaff(db, access.tenantId, null)
    : [];
  const branches =
    canManage && can(access, "branches.read")
      ? await listBranches(db, access)
      : [];
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
        {can(access, "roles.manage") ? (
          <Link
            href="/admin/tasks/access"
            className="mt-2 inline-flex min-h-11 items-center underline"
          >
            {messages.grants.link}
          </Link>
        ) : null}
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.mine}</h2>
        <TaskTable tasks={mine} caption={m.mine} />
      </section>
      {canManage ? (
        <>
          <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
            <h2 className="text-xl font-semibold">{m.all}</h2>
            <TaskTable tasks={all} caption={m.all} />
          </section>
          <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
            <h2 className="text-xl font-semibold">{m.newHeading}</h2>
            <CreateTaskForm
              action={createTaskAction}
              staff={staff.map((s) => ({
                value: s.membershipId,
                label: s.name,
              }))}
              branches={branches.map((b) => ({ value: b.id, label: b.name }))}
              initial={{
                title: prefillText(query, "title", 200),
                dueOn: prefillDate(query, "due"),
              }}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}
