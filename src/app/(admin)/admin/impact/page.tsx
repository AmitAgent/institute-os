import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listEvaluations } from "@/modules/education/impact";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.impact;

/** The impact pilot (Phase 65): evaluations, newest first. Owner only. */
export default async function ImpactPage() {
  const access = await requirePermission("impact.manage");
  const on = await isFeatureEnabled(
    getDb(),
    access.tenantId,
    "education.impact",
  );
  const rows = on ? await listEvaluations(getDb(), access) : [];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {!on ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <>
          <Link
            href="/admin/impact/new"
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {m.create}
          </Link>
          {rows.length === 0 ? (
            <EmptyState title={m.none} />
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 p-3">
                  <Link
                    href={`/admin/impact/${r.id}`}
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                  >
                    {r.title}
                  </Link>
                  <span className="text-sm text-ink-muted">
                    {m.statuses[r.status]} · {m.designs[r.design]} ·{" "}
                    {formatDay(r.followUpTo)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
