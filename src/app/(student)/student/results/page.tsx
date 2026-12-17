import { ExamResultCard } from "@/components/portal/exam-result";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myResults } from "@/modules/student-portal";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;
const p = messages.parentPortal;

/** The student's published results and report cards (Phase 47). Only published or corrected versions. */
export default async function StudentResultsPage() {
  const access = await requirePermission("portal.student.access");
  const results = await myResults(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.resultsTitle}</h1>
        <p className="text-slate-700">{m.resultsIntro}</p>
      </div>
      {results === null ? <Alert variant="info">{m.notLinked}</Alert> : null}
      {results?.enrollments.map((e) => (
        <section
          key={e.enrollmentId}
          aria-label={`${e.branchName} · ${e.programName}`}
          className="flex flex-col gap-4 border-t border-slate-300 pt-4"
        >
          <h2 className="text-lg font-semibold">
            {e.branchName} · {e.programName}
          </h2>
          {e.reportCards.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {e.reportCards.map((c) => (
                <li key={c.id}>
                  <a
                    href={`/student/report-cards/${c.id}`}
                    className="inline-flex min-h-11 items-center underline"
                  >
                    {p.downloadReportCard.replace("{title}", c.title)}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          {e.results.length === 0 ? <p>{p.resultsNone}</p> : null}
          {e.results.map((r) => (
            <ExamResultCard key={r.publicationId} r={r} />
          ))}
        </section>
      ))}
    </div>
  );
}
