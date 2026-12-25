import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { ClassTestCard } from "@/components/portal/class-test-card";
import { ExamResultCard } from "@/components/portal/exam-result";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  getMyChildClassTests,
  getMyChildResults,
  listMyChildren,
} from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

const day = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);

/**
 * Results in the parent menu (Phase 40): the current published version of each examination, per child. A guardian
 * with several children switches with the links at the top; `?child=` only picks from the verified list, so another
 * family's id shows nothing. Notification messages link here (after sign-in), never to a public page.
 */
export default async function ParentResultsPage({
  searchParams,
}: {
  searchParams: Promise<{ child?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const db = getDb();
  const children = await listMyChildren(db, access);
  const { child: wanted } = await searchParams;
  const chosen =
    children.find((c) => c.studentId === wanted) ?? children[0] ?? null;
  const results = chosen
    ? await getMyChildResults(db, access, chosen.studentId)
    : null;
  const classTests = chosen
    ? await getMyChildClassTests(db, access, chosen.studentId)
    : [];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.resultsTitle}</h1>
        <p className="text-slate-700">{m.resultsIntro}</p>
      </div>
      {children.length === 0 ? <EmptyState title={m.none} /> : null}
      {children.length > 1 ? (
        <nav aria-label={m.resultsChildPicker}>
          <ul className="flex flex-wrap gap-2">
            {children.map((c) => (
              <li key={c.studentId}>
                <Link
                  href={`/parent/results?child=${c.studentId}`}
                  aria-current={
                    c.studentId === chosen?.studentId ? "page" : undefined
                  }
                  className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 aria-[current=page]:bg-slate-900 aria-[current=page]:text-white"
                >
                  {c.fullName}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {chosen ? (
        <h2 className="text-wrap-name text-xl font-semibold">
          {m.resultsFor.replace("{name}", chosen.fullName)}
        </h2>
      ) : null}
      {chosen && !results ? (
        <Alert variant="info">{m.resultsNotShared}</Alert>
      ) : null}
      {results?.enrollments.map((e) => (
        <section
          key={e.enrollmentId}
          aria-label={`${e.branchName} · ${e.programName}`}
          className="flex flex-col gap-4 border-t border-slate-300 pt-4"
        >
          <h3 className="text-lg font-semibold">
            {e.branchName} · {e.programName}
          </h3>
          {e.reportCards.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h4 className="font-medium">{m.reportCards}</h4>
              <ul className="flex flex-col gap-2">
                {e.reportCards.map((c) => (
                  <li key={c.id}>
                    <a
                      href={`/parent/children/${results.studentId}/report-cards/${c.id}`}
                      className="inline-flex min-h-11 items-center underline"
                    >
                      {m.downloadReportCard.replace("{title}", c.title)}
                    </a>
                    <span className="ml-2 text-sm text-slate-700">
                      {day(c.generatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {classTests
            .filter((t) => t.enrollmentId === e.enrollmentId)
            .map((t) => (
              <ClassTestCard key={t.shareId} t={t} />
            ))}
          {e.results.length === 0 ? <p>{m.resultsNone}</p> : null}
          {e.results.map((r) => (
            <ExamResultCard key={r.publicationId} r={r} />
          ))}
        </section>
      ))}
    </div>
  );
}
