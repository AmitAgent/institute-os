import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getStudentConcepts } from "@/modules/education/insights";
import { requirePermission } from "@/modules/identity-access/context";
import { formatDay } from "@/modules/finance/format";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.insights;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const card = "flex flex-col gap-2 rounded-md border border-slate-300 p-3";

/**
 * One student's concepts with the evidence behind each (Phase 63), for staff who teach or oversee one of the student's
 * classes. Attendance and published results appear as context only, never as a score. Staff only.
 */
export default async function StudentConceptsPage({
  params,
}: {
  params: Promise<{ enrollmentId: string }>;
}) {
  const access = await requirePermission("insights.read");
  const { enrollmentId } = await params;
  const [view, tenant] = await Promise.all([
    getStudentConcepts(getDb(), access, enrollmentId),
    requireTenant(),
  ]);
  if (!view) notFound();
  const zone = tenant.settings.timezone;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/insights"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {fill(m.studentTitle, { name: view.fullName })}
        </h1>
        <p className="text-slate-700">
          {view.groups.map((g) => g.label).join(", ")}
        </p>
        <p className="text-slate-700">{m.studentIntro}</p>
      </div>
      {view.concepts.length === 0 ? (
        <p>{m.studentNone}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.concepts.map((c) => (
            <li key={c.conceptId} className={card}>
              <h2 className="text-wrap-name font-semibold">
                <Link
                  href={`/admin/insights/${c.conceptId}?group=${encodeURIComponent(c.groupKey)}`}
                  className="underline"
                >
                  {c.conceptTitle}
                </Link>{" "}
                · {c.subjectName}
              </h2>
              <p>
                {m.states[c.judgement.state]} ·{" "}
                {fill(m.childCounts, {
                  understood: c.counts.understood,
                  partly: c.counts.partly,
                  notYet: c.counts.not_yet,
                })}
              </p>
              <ul className="list-disc pl-5 text-sm">
                {c.evidence.map((e) => (
                  <li key={e.id}>
                    {formatDate(e.recordedAt, zone)} · {m.types[e.type]} ·{" "}
                    {m.results[e.result]}
                    {e.recordedByName ? ` · ${e.recordedByName}` : ""}
                    {e.note ? ` · ${e.note}` : ""}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{m.observationsTitle}</h2>
        {view.observations.length === 0 ? (
          <p>{m.observationsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.observations.map((o) => (
              <li key={o.id} className={card}>
                <p className="text-sm text-slate-700">
                  {formatDay(o.observedOn)} · {o.writtenByName}
                  {o.conceptTitle ? ` · ${o.conceptTitle}` : ""}
                </p>
                <p className="text-wrap-name">{o.note}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-2 border-t border-slate-300 pt-4">
        <h2 className="text-lg font-semibold">{m.contextTitle}</h2>
        <p className="text-sm">
          {fill(m.contextAttendance, view.context.attendance)}
        </p>
        <h3 className="text-sm font-medium">{m.contextResults}</h3>
        {view.context.results.length === 0 ? (
          <p className="text-sm">{m.contextNoResults}</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {view.context.results.map((r) => (
              <li key={`${r.exam}|${r.publishedAt.toISOString()}`}>
                {r.exam}
                {r.percent ? ` · ${r.percent}%` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
