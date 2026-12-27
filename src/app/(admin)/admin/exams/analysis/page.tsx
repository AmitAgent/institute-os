import { DataTable } from "@/components/ui/table";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getExamAnalysis,
  listAnalysedStudents,
  type GroupAnalysis,
} from "@/modules/examinations";
import { listCardChoices } from "@/modules/examinations/report-cards";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.analysis;
const dash = (v: string | null) => v ?? "—";

function SubjectTable({ rows }: { rows: GroupAnalysis["subjects"] }) {
  return (
    <DataTable
      caption={m.title}
      headers={[
        messages.reportCards.subject,
        m.average,
        m.highest,
        m.lowest,
        m.pass,
        m.marked,
        m.absent,
        m.missing,
      ]}
      rows={rows.map((s) => [
        <span key="c">
          {s.subjectName} ({s.maxMarks})
        </span>,
        dash(s.averagePercent),
        dash(s.highest),
        dash(s.lowest),
        dash(s.passPercent),
        s.marked,
        s.absent,
        s.missing,
      ])}
    />
  );
}

/** Result analysis (Phase 41): per subject figures per class or batch, side by side, from published results only. */
export default async function AnalysisPage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string; group?: string }>;
}) {
  const access = await requirePermission("exams.read");
  const q = await searchParams;
  const db = getDb();
  const exams = (await listCardChoices(db, access)).flatMap((c) =>
    "examinationId" in c.key
      ? [{ id: c.key.examinationId, title: c.title }]
      : [],
  );
  const analysis = q.exam ? await getExamAnalysis(db, access, q.exam) : null;
  const students =
    analysis && q.group
      ? await listAnalysedStudents(db, access, analysis.examinationId, q.group)
      : [];
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/exams", label: messages.exams.title }}
        title={m.title}
        description={m.intro}
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {m.pick}
          <select
            name="exam"
            defaultValue={q.exam ?? ""}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base"
          >
            <option value="">—</option>
            {exams.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          {m.pick}
        </button>
      </form>
      {q.exam && !analysis ? <EmptyState title={m.none} body="" /> : null}
      {analysis ? (
        <>
          <h2 className="text-wrap-name text-lg font-semibold">
            {analysis.name}
          </h2>
          {analysis.limitedToOwnGroups ? (
            <p className="text-ink-muted">{m.limited}</p>
          ) : null}
          {analysis.groups.length === 0 ? (
            <EmptyState title={m.none} body="" />
          ) : (
            <>
              <section className="flex flex-col gap-2">
                <h3 className="text-lg font-semibold">{m.comparison}</h3>
                <DataTable
                  caption={m.title}
                  headers={[
                    messages.reportCards.group,
                    m.students,
                    m.complete,
                    m.average,
                    m.pass,
                  ]}
                  rows={analysis.groups.map((g) => [
                    <Link
                      key="c"
                      href={`/admin/exams/analysis?exam=${analysis.examinationId}&group=${encodeURIComponent(g.groupKey)}`}
                      className="underline"
                    >
                      {g.groupLabel}
                    </Link>,
                    g.studentCount,
                    g.summary.complete,
                    dash(g.summary.averagePercent),
                    dash(g.summary.passPercent),
                  ])}
                />
              </section>
              {analysis.groups.length > 1 ? (
                <section className="flex flex-col gap-2">
                  <h3 className="text-lg font-semibold">{m.overall}</h3>
                  <SubjectTable rows={analysis.overall} />
                </section>
              ) : null}
              {analysis.groups.map((g) => (
                <section key={g.groupKey} className="flex flex-col gap-2">
                  <h3 className="text-lg font-semibold">{g.groupLabel}</h3>
                  <SubjectTable rows={g.subjects} />
                </section>
              ))}
            </>
          )}
          {students.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-lg font-semibold">{m.trend}</h3>
              <ul className="flex flex-wrap gap-2">
                {students.map((s) => (
                  <li key={s.enrollmentId}>
                    <Link
                      href={`/admin/exams/analysis/student/${s.enrollmentId}`}
                      className={buttonClass("secondary")}
                    >
                      {s.fullName}
                      {s.percent !== null ? ` · ${s.percent}%` : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
