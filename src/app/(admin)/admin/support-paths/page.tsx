import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { activityConceptChoices } from "@/modules/education/activities";
import { listInsightChoices } from "@/modules/education/insights";
import { listSupportPaths } from "@/modules/education/support";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { startPathAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.supportPaths;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** Support paths (Phase 71, ADR-0076): the concepts with a path, and where to review suggestions. */
export default async function SupportPathsPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("insights.read");
  const db = getDb();
  const { outcome } = await searchParams;
  if (!(await isFeatureEnabled(db, access.tenantId, "education.support")))
    return <Alert variant="info">{m.off}</Alert>;
  const [paths, concepts, classes] = await Promise.all([
    listSupportPaths(db, access),
    activityConceptChoices(db, access),
    listInsightChoices(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {outcome ? <Alert variant="error">{outcome}</Alert> : null}
      {paths.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {paths.map((p) => (
            <li key={p.id}>
              <Link
                href={`/admin/support-paths/${p.id}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {p.conceptTitle} · {m.statuses[p.status]} ·{" "}
                {fill(m.steps, { count: p.steps })}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {can(access, "activities.manage") && concepts.length ? (
        <form
          action={startPathAction}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="flex flex-col gap-1 text-sm">
            {m.concept}
            <select name="conceptId" required className={field}>
              {concepts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonClass("secondary")}>
            {m.start}
          </button>
        </form>
      ) : null}
      {can(access, "insights.record") && classes.length ? (
        <section aria-labelledby="suggest" className="flex flex-col gap-3">
          <h2 id="suggest" className="text-lg font-semibold">
            {m.suggestionsTitle}
          </h2>
          <ul className="flex flex-col gap-1">
            {classes.map((c) => (
              <li key={`${c.groupKey}-${c.conceptId}`}>
                <Link
                  href={`/admin/support-paths/suggestions?group=${encodeURIComponent(c.groupKey)}&concept=${c.conceptId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {c.groupLabel} · {c.conceptTitle} ({c.subjectName})
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
