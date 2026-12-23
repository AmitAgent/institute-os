import Link from "next/link";
import { notFound } from "next/navigation";
import {
  HistoryFilters,
  HistoryList,
  dayLabel,
} from "@/components/continuity/history-list";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getLearningHistory } from "@/modules/continuity";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.continuity;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * One student's learning history for staff (Phase 69, ADR-0074): teachers for students in a group they teach,
 * reviewers for their branches. Every look is audited. Anyone else gets 404.
 */
export default async function StudentHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("students.learning_history");
  const { studentId } = await params;
  const query = await searchParams;
  const db = getDb();
  if (!(await isFeatureEnabled(db, access.tenantId, "students.history")))
    return <Alert variant="info">{m.off}</Alert>;
  const history = await getLearningHistory(db, access, studentId, {
    subjectId: one(query.subject) || undefined,
    from: one(query.from) || undefined,
    to: one(query.to) || undefined,
    since: one(query.since) === "last_class" ? "last_class" : undefined,
  });
  if (!history) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/students/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {history.student.fullName}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.historyTitle.replace("{name}", history.student.fullName)}
        </h1>
        <p className="text-slate-700">{m.historyIntro}</p>
      </div>
      <HistoryFilters
        subjects={history.subjects}
        subjectId={history.subjectId}
        from={history.from}
        to={history.to}
        since={!!history.since}
      />
      {history.since ? (
        <Alert variant="info">
          {history.since.lessonOn
            ? m.sinceNote.replace("{date}", dayLabel(history.since.lessonOn))
            : m.sinceNone}
        </Alert>
      ) : null}
      <p className="text-sm text-slate-700">
        {m.period
          .replace("{from}", dayLabel(history.from))
          .replace("{to}", dayLabel(history.to))}
      </p>
      <HistoryList entries={history.entries} />
    </div>
  );
}
