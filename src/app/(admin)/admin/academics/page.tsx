import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { StatusBadge } from "@/components/organisation/badges";
import { YearForm } from "@/components/academics/forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  DEFAULT_ACADEMIC_YEAR_START_MONTH,
  getCurrentAcademicYear,
  listAcademicYears,
  suggestAcademicYear,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { createYearAction } from "./actions";

const m = messages.academics;

/** The year after the newest one, or the one starting this calendar year when there is none. Only pre-fills a form. */
function suggestion(newestStart: string | undefined) {
  const startMonth = DEFAULT_ACADEMIC_YEAR_START_MONTH;
  const now = new Date();
  const fallback =
    now.getUTCMonth() + 1 < startMonth
      ? now.getUTCFullYear() - 1
      : now.getUTCFullYear();
  const next = newestStart ? Number(newestStart.slice(0, 4)) + 1 : fallback;
  try {
    return suggestAcademicYear(next, startMonth);
  } catch {
    return undefined;
  }
}

export default async function AcademicsPage() {
  const access = await requirePermission("academics.read");
  const db = getDb();
  const canManage = can(access, "academics.manage") && hasAllBranches(access);
  const [years, current] = await Promise.all([
    listAcademicYears(db, access, { includeArchived: true }),
    getCurrentAcademicYear(db, access),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={m.title} description={m.intro} />

      <nav aria-label={m.title} className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/admin/academics/classes"
          className="flex min-h-11 flex-col gap-1 rounded-control border border-line p-4 transition-colors hover:border-brand hover:bg-brand-soft bg-surface"
        >
          <span className="text-lg font-semibold underline">
            {m.overviewClasses}
          </span>
          <span className="text-ink-muted">{m.overviewClassesText}</span>
        </Link>
        <Link
          href="/admin/academics/subjects"
          className="flex min-h-11 flex-col gap-1 rounded-control border border-line p-4 transition-colors hover:border-brand hover:bg-brand-soft bg-surface"
        >
          <span className="text-lg font-semibold underline">
            {m.overviewSubjects}
          </span>
          <span className="text-ink-muted">{m.overviewSubjectsText}</span>
        </Link>
        <Link
          href="/admin/academics/coaching"
          className="flex min-h-11 flex-col gap-1 rounded-control border border-line p-4 transition-colors hover:border-brand hover:bg-brand-soft bg-surface"
        >
          <span className="text-lg font-semibold underline">
            {messages.coaching.overviewTitle}
          </span>
          <span className="text-ink-muted">
            {messages.coaching.overviewText}
          </span>
        </Link>
      </nav>

      <section aria-labelledby="years" className="flex flex-col gap-3">
        <h2 id="years" className="text-lg font-semibold">
          {m.yearsHeading}
        </h2>
        <p className="text-ink-muted">{m.yearsIntro}</p>
        {!canManage ? <Alert variant="info">{m.yearsAllBranches}</Alert> : null}
        <Table
          caption={m.yearsHeading}
          headers={[m.yearName, m.yearStarts, m.yearEnds, m.status, ""]}
          emptyTitle={m.noYears}
          rows={years.map((year) => [
            <span key="n" className="font-medium">
              {year.name}
              {current?.id === year.id ? (
                <span className="ml-2 rounded-badge border border-success-line bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
                  {m.currentYear}
                </span>
              ) : null}
            </span>,
            <span key="s" className="num">
              {year.startsOn}
            </span>,
            <span key="e" className="num">
              {year.endsOn}
            </span>,
            <StatusBadge key="st" archived={year.archivedAt !== null} />,
            <Link
              key="o"
              href={`/admin/academics/years/${year.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.open}
              <span className="sr-only"> {year.name}</span>
            </Link>,
          ])}
        />
        {canManage ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.addYear}
            </summary>
            <div className="mt-4 max-w-2xl">
              <YearForm
                action={createYearAction}
                suggestion={suggestion(
                  years.reduce<string | undefined>(
                    (newest, y) =>
                      newest === undefined || y.startsOn > newest
                        ? y.startsOn
                        : newest,
                    undefined,
                  ),
                )}
              />
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}
