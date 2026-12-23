import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { listInterventions } from "@/modules/education/interventions";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.interventions;

/** Interventions in your classes (Phase 64): overdue follow-ups first. Staff only. */
export default async function InterventionsPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string }>;
}) {
  const access = await requirePermission("interventions.manage");
  const query = await searchParams;
  const on = await isFeatureEnabled(
    getDb(),
    access.tenantId,
    "education.interventions",
  );
  const rows = on
    ? await listInterventions(getDb(), access, {
        status: query.all ? "all" : "open",
      })
    : [];
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
        <p className="text-slate-700">{m.planFrom}</p>
      </div>
      {!on ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <>
          <Link
            href={
              query.all ? "/admin/interventions" : "/admin/interventions?all=1"
            }
            className="inline-flex min-h-11 items-center self-start underline"
          >
            {query.all ? m.showOpen : m.showAll}
          </Link>
          {rows.length === 0 ? (
            <EmptyState title={m.none} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-300">
                    <th className="py-2 pr-3">{m.colConcept}</th>
                    <th className="py-2 pr-3">{m.colGroup}</th>
                    <th className="py-2 pr-3">{m.colAction}</th>
                    <th className="py-2 pr-3">{m.colState}</th>
                    <th className="py-2 pr-3">{m.colFollowUp}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-slate-200">
                      <td className="py-2 pr-3">
                        <Link
                          href={`/admin/interventions/${r.id}`}
                          className="inline-flex min-h-11 items-center underline"
                        >
                          {r.conceptTitle}
                        </Link>
                        <span className="block text-slate-600">
                          {r.subjectName}
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        {r.groupLabel}
                        <span className="block text-slate-600">
                          {r.children
                            ? m.childrenCount.replace(
                                "{count}",
                                String(r.children),
                              )
                            : m.wholeGroup}
                        </span>
                      </td>
                      <td className="py-2 pr-3">{m.actions[r.action]}</td>
                      <td className="py-2 pr-3">
                        {m.statuses[r.status]} · {formatDay(r.plannedOn)}
                      </td>
                      <td className="py-2 pr-3">
                        {r.overdue ? (
                          <strong className="text-red-800">
                            {m.overdue} · {formatDay(r.followUpOn!)}
                          </strong>
                        ) : r.followUpDone ? (
                          m.followedUp
                        ) : r.followUpOn ? (
                          formatDay(r.followUpOn)
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
