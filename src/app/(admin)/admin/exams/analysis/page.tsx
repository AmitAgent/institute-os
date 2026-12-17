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
const cell = "border-b border-slate-200 px-2 py-2 text-right tabular-nums";
const dash = (v: string | null) => v ?? "—";

function SubjectTable({ rows }: { rows: GroupAnalysis["subjects"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th className="border-b border-slate-300 px-2 py-2 text-left">
              {messages.reportCards.subject}
            </th>
            <th className={cell}>{m.average}</th>
            <th className={cell}>{m.highest}</th>
            <th className={cell}>{m.lowest}</th>
            <th className={cell}>{m.pass}</th>
            <th className={cell}>{m.marked}</th>
            <th className={cell}>{m.absent}</th>
            <th className={cell}>{m.missing}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.paperId}>
              <th
                scope="row"
                className="border-b border-slate-200 px-2 py-2 text-left font-normal"
              >
                {s.subjectName} ({s.maxMarks})
              </th>
              <td className={cell}>{dash(s.averagePercent)}</td>
              <td className={cell}>{dash(s.highest)}</td>
              <td className={cell}>{dash(s.lowest)}</td>
              <td className={cell}>{dash(s.passPercent)}</td>
              <td className={cell}>{s.marked}</td>
              <td className={cell}>{s.absent}</td>
              <td className={cell}>{s.missing}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
      <Link
        href="/admin/exams"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.exams.title}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {m.pick}
          <select
            name="exam"
            defaultValue={q.exam ?? ""}
            className="min-h-11 rounded-md border border-slate-400 bg-white px-3 text-base"
          >
            <option value="">—</option>
            {exams.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
        >
          {m.pick}
        </button>
      </form>
      {q.exam && !analysis ? <EmptyState title={m.none} body="" /> : null}
      {analysis ? (
        <>
          <h2 className="text-wrap-name text-xl font-semibold">
            {analysis.name}
          </h2>
          {analysis.limitedToOwnGroups ? (
            <p className="text-slate-700">{m.limited}</p>
          ) : null}
          {analysis.groups.length === 0 ? (
            <EmptyState title={m.none} body="" />
          ) : (
            <>
              <section className="flex flex-col gap-2">
                <h3 className="text-lg font-semibold">{m.comparison}</h3>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr>
                        <th className="border-b border-slate-300 px-2 py-2 text-left">
                          {messages.reportCards.group}
                        </th>
                        <th className={cell}>{m.students}</th>
                        <th className={cell}>{m.complete}</th>
                        <th className={cell}>{m.average}</th>
                        <th className={cell}>{m.pass}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.groups.map((g) => (
                        <tr key={g.groupKey}>
                          <th
                            scope="row"
                            className="border-b border-slate-200 px-2 py-2 text-left font-normal"
                          >
                            <Link
                              href={`/admin/exams/analysis?exam=${analysis.examinationId}&group=${encodeURIComponent(g.groupKey)}`}
                              className="underline"
                            >
                              {g.groupLabel}
                            </Link>
                          </th>
                          <td className={cell}>{g.studentCount}</td>
                          <td className={cell}>{g.summary.complete}</td>
                          <td className={cell}>
                            {dash(g.summary.averagePercent)}
                          </td>
                          <td className={cell}>
                            {dash(g.summary.passPercent)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                      className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-3 hover:bg-slate-50"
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
