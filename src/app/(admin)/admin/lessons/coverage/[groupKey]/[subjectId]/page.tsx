import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, type Tone } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { getLessonCoverage } from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";

const m = messages.lessons;
const tone: Record<"taught" | "planned" | "untouched", Tone> = {
  taught: "success",
  planned: "warning",
  untouched: "neutral",
};

/**
 * Coverage of one subject in one class or batch (Phase 59): units taught, planned or not yet touched, with dates,
 * and the concepts taught with their reviewed objectives (Phase 60 flags concepts without one). Readers in the
 * branch and the group's teachers; anyone else gets 404.
 */
export default async function CoverageDetailPage({
  params,
}: {
  params: Promise<{ groupKey: string; subjectId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const p = await params;
  const view = await getLessonCoverage(
    getDb(),
    access,
    decodeURIComponent(p.groupKey),
    p.subjectId,
  );
  if (!view) notFound();
  const linkConcepts = can(access, "concepts.read");
  const withoutObjective = view.concepts.filter((c) => !c.objectives).length;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/lessons/coverage", label: m.coverageTitle }}
        title={fill(m.coverageFor, {
          subject: view.subjectName,
          group: view.groupLabel,
        })}
      />
      <DataTable
        caption={m.coverageTitle}
        headers={[m.unitCol, m.stateCol, m.progressCol, m.datesCol]}
        rows={view.units.map((u) => [
          u.title,
          <Badge key="state" tone={tone[u.state]}>
            {m.state[u.state]}
          </Badge>,
          m.progress[u.progress],
          u.taughtOn.join(", ") || "—",
        ])}
      />
      {view.unplanned ? (
        <p className="text-sm text-ink-muted">
          {fill(m.unplanned, { count: view.unplanned })}
        </p>
      ) : null}
      <section aria-labelledby="taught" className="flex flex-col gap-2">
        <h2 id="taught" className="text-lg font-semibold">
          {m.conceptsTaught}
        </h2>
        {withoutObjective ? (
          <p className="text-sm text-ink-muted">
            {fill(m.withoutObjective, { count: withoutObjective })}
          </p>
        ) : null}
        {view.concepts.length === 0 ? (
          <p className="text-ink-muted">{m.coverageNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {view.concepts.map((c) => (
              <li key={c.id}>
                {linkConcepts ? (
                  <Link
                    href={`/admin/concepts/${c.id}`}
                    className="font-medium text-brand underline underline-offset-4"
                  >
                    {c.title}
                  </Link>
                ) : (
                  <span className="font-medium">{c.title}</span>
                )}{" "}
                <span className="text-sm text-ink-muted">
                  {fill(m.timesTaught, {
                    times: c.times,
                    date: c.lastTaughtOn,
                  })}
                  {" · "}
                  {c.objectives
                    ? fill(m.objectives, { count: c.objectives })
                    : m.noObjective}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
