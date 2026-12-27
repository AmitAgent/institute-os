import { DataTable } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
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
      <PageHeader
        title={m.title}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.intro}</p>
            <p className="text-ink-muted">{m.planFrom}</p>
          </div>
        }
      />
      {!on ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <>
          <Link
            href={
              query.all ? "/admin/interventions" : "/admin/interventions?all=1"
            }
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {query.all ? m.showOpen : m.showAll}
          </Link>
          {rows.length === 0 ? (
            <EmptyState title={m.none} />
          ) : (
            <DataTable
              caption={m.title}
              headers={[
                m.colConcept,
                m.colGroup,
                m.colAction,
                m.colState,
                m.colFollowUp,
              ]}
              rows={rows.map((r) => [
                <span key="c">
                  <Link
                    href={`/admin/interventions/${r.id}`}
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                  >
                    {r.conceptTitle}
                  </Link>
                  <span className="block text-ink-muted">{r.subjectName}</span>
                </span>,
                <span key="c">
                  {r.groupLabel}
                  <span className="block text-ink-muted">
                    {r.children
                      ? fill(m.childrenCount, { count: r.children })
                      : m.wholeGroup}
                  </span>
                </span>,
                m.actions[r.action],
                <span key="c">
                  {m.statuses[r.status]} · {formatDay(r.plannedOn)}
                </span>,
                r.overdue ? (
                  <strong className="text-danger">
                    {m.overdue} · {formatDay(r.followUpOn!)}
                  </strong>
                ) : r.followUpDone ? (
                  m.followedUp
                ) : r.followUpOn ? (
                  formatDay(r.followUpOn)
                ) : (
                  "—"
                ),
              ])}
            />
          )}
        </>
      )}
    </div>
  );
}
