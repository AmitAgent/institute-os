import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getExamResults,
  plainNumber,
  type Evaluation,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.exams;

const cell = (e: Evaluation | null) => {
  if (!e || e.state === "not_entered") return "–";
  if (e.state === "absent") return m.absentShort;
  return `${e.marks} (${e.grade})`;
};

/**
 * The staff result view (22B.2): every student with marks, by paper, with totals. Oversight staff in the branch only;
 * everyone else gets 404. Says plainly when sheets are not yet published. Guardians do not see results (no phase yet).
 */
export default async function ExamResultsPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const access = await requirePermission("exams.read");
  const { examId } = await params;
  const results = await getExamResults(getDb(), access, examId);
  if (!results) notFound();
  const sheets = Object.values(results.states).reduce((a, b) => a + b, 0);
  const pending = sheets - results.states.published;
  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`/admin/exams/${examId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{m.resultsHeading}</h1>
        <p className="mt-1 text-slate-700">{m.resultsIntro}</p>
        <p className="mt-1 text-sm text-slate-700">
          {m.sheetStates
            .replace("{draft}", String(results.states.draft))
            .replace("{submitted}", String(results.states.submitted))
            .replace("{in_review}", String(results.states.in_review))
            .replace("{published}", String(results.states.published))}
        </p>
      </div>
      {pending > 0 ? (
        <Alert variant="warning">
          {m.notFinal
            .replace("{pending}", String(pending))
            .replace("{sheets}", String(sheets))}
        </Alert>
      ) : null}
      {results.rows.length === 0 ? (
        <EmptyState title={m.noResults} body="" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-400">
                <th scope="col" className="p-2">
                  {m.student}
                </th>
                {results.papers.map((p) => (
                  <th key={p.id} scope="col" className="p-2">
                    {p.subjectName} ({plainNumber(p.maxMarks)})
                  </th>
                ))}
                <th scope="col" className="p-2">
                  {m.total}
                </th>
              </tr>
            </thead>
            <tbody>
              {results.rows.map((row) => (
                <tr
                  key={row.enrollmentId}
                  className="border-b border-slate-200"
                >
                  <th scope="row" className="p-2 font-medium">
                    <span className="text-wrap-name">{row.fullName}</span>
                    <span className="block text-xs font-normal text-slate-700">
                      {row.groupLabel}
                    </span>
                  </th>
                  {results.papers.map((p) => (
                    <td key={p.id} className="p-2">
                      {cell(row.papers[p.id] ?? null)}
                    </td>
                  ))}
                  <td className="p-2">
                    {row.total.obtained} / {row.total.maximum}
                    {row.total.percent ? ` (${row.total.percent}%)` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
