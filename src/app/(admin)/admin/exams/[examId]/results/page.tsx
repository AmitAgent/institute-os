import { DataTable } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: `/admin/exams/${examId}`, label: m.title }}
        title={m.resultsHeading}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.resultsIntro}</p>
            <p className="mt-1 text-sm text-ink-muted">
              {m.sheetStates
                .replace("{draft}", String(results.states.draft))
                .replace("{submitted}", String(results.states.submitted))
                .replace("{in_review}", String(results.states.in_review))
                .replace("{published}", String(results.states.published))}
            </p>
          </div>
        }
      />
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
        <DataTable
          caption={m.resultsHeading}
          headers={[
            m.student,
            ...results.papers.map(
              (p) => `${p.subjectName} (${plainNumber(p.maxMarks)})`,
            ),
            m.total,
          ]}
          rows={results.rows.map((row) => [
            <span key="c">
              <span className="text-wrap-name">{row.fullName}</span>
              <span className="block text-xs font-normal text-ink-muted">
                {row.groupLabel}
              </span>
            </span>,
            ...results.papers.map((p) => cell(row.papers[p.id] ?? null)),
            <span key="c">
              {row.total.obtained} / {row.total.maximum}
              {row.total.percent ? ` (${row.total.percent}%)` : ""}
            </span>,
          ])}
        />
      )}
    </div>
  );
}
