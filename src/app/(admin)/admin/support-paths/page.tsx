import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { activityConceptChoices } from "@/modules/education/activities";
import { listInsightChoices } from "@/modules/education/insights";
import { listSupportPaths } from "@/modules/education/support";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { startPathAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.supportPaths;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? <Alert variant="error">{outcome}</Alert> : null}
      {paths.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {paths.map((p) => (
            <li key={p.id}>
              <Link
                href={`/admin/support-paths/${p.id}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {p.conceptTitle} · {m.statuses[p.status]} ·{" "}
                {m.steps.replace("{count}", String(p.steps))}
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
          <button
            type="submit"
            className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
          >
            {m.start}
          </button>
        </form>
      ) : null}
      {can(access, "insights.record") && classes.length ? (
        <section aria-labelledby="suggest" className="flex flex-col gap-3">
          <h2 id="suggest" className="text-xl font-semibold">
            {m.suggestionsTitle}
          </h2>
          <ul className="flex flex-col gap-1">
            {classes.map((c) => (
              <li key={`${c.groupKey}-${c.conceptId}`}>
                <Link
                  href={`/admin/support-paths/suggestions?group=${encodeURIComponent(c.groupKey)}&concept=${c.conceptId}`}
                  className="inline-flex min-h-11 items-center underline"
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
