import { ExamResultCard } from "@/components/portal/exam-result";
import { UpcomingExams } from "@/components/portal/upcoming-exams";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myResults, myUpcomingExams } from "@/modules/student-portal";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;
const p = messages.parentPortal;

/** The student's published results and report cards (Phase 47). Only published or corrected versions. */
export default async function StudentResultsPage() {
  const access = await requirePermission("portal.student.access");
  const db = getDb();
  const [results, exams] = await Promise.all([
    myResults(db, access),
    myUpcomingExams(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.resultsTitle} description={m.resultsIntro} />
      {results === null ? <Alert variant="info">{m.notLinked}</Alert> : null}
      <UpcomingExams exams={exams ?? []} />
      {results?.enrollments.map((e) => (
        <section
          key={e.enrollmentId}
          aria-label={`${e.branchName} · ${e.programName}`}
          className="flex flex-col gap-4"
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
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
