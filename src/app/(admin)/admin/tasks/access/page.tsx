import Link from "next/link";
import { GrantForm, RevokeGrantForm } from "@/components/tasks/grant-forms";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import { formatDate } from "@/modules/students/format";
import {
  GRANTABLE_PERMISSIONS,
  listGrants,
} from "@/modules/tasks-approvals/grants";
import { assignableStaff, listTasks } from "@/modules/tasks-approvals/tasks";
import { requireTenant } from "@/modules/tenancy/current";
import { grantAction, revokeAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.grants;
const t = messages.tasks;

/** Temporary access (Phase 27A.2): the owner lends a permission until a date and can revoke it at once. */
export default async function AccessGrantsPage() {
  const access = await requirePermission("roles.manage");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const [grants, staff, tasks] = await Promise.all([
    listGrants(db, access),
    assignableStaff(db, access.tenantId, null),
    listTasks(db, access, "all"),
  ]);
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <Link
        href="/admin/tasks"
        className="inline-flex min-h-11 items-center underline"
      >
        {t.backToTasks}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.listHeading}</h2>
        <Table
          caption={m.listHeading}
          headers={[m.colWho, m.colWhat, m.colUntil, m.colState]}
          emptyTitle={m.none}
          rows={grants.map((g) => [
            <span key="w" className="flex flex-col">
              <span>{g.granteeName}</span>
              <span className="text-xs text-slate-700">{g.reason}</span>
            </span>,
            <span key="p" className="flex flex-col">
              <span className="font-mono text-sm">{g.permission}</span>
              {g.resourceType ? (
                <span className="text-xs text-slate-700">
                  {m.onRecord.replace(
                    "{type}",
                    t.resourceTypes[
                      g.resourceType as keyof typeof t.resourceTypes
                    ]?.toLowerCase() ?? g.resourceType,
                  )}
                </span>
              ) : null}
            </span>,
            formatDate(g.expiresAt, timeZone),
            g.revokedAt ? (
              m.revokedOn.replace("{date}", formatDate(g.revokedAt, timeZone))
            ) : g.live ? (
              <span key="s" className="flex flex-col gap-1">
                <span>{m.live}</span>
                <RevokeGrantForm action={revokeAction} grantId={g.id} />
              </span>
            ) : (
              m.expired
            ),
          ])}
        />
      </section>
      <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
        <h2 className="text-xl font-semibold">{m.newHeading}</h2>
        <GrantForm
          action={grantAction}
          staff={staff
            .filter((s) => s.membershipId !== access.membershipId)
            .map((s) => ({ value: s.membershipId, label: s.name }))}
          permissions={GRANTABLE_PERMISSIONS.map((k) => ({
            value: k,
            label: `${k}: ${PERMISSIONS[k].description}`,
          }))}
          tasks={tasks
            .filter((x) => x.status === "open" || x.status === "in_progress")
            .map((x) => ({
              value: x.id,
              label: `${x.title} (${x.assigneeName})`,
            }))}
          resourceTypes={Object.entries(t.resourceTypes).map(
            ([value, label]) => ({
              value,
              label,
            }),
          )}
        />
      </section>
    </div>
  );
}
