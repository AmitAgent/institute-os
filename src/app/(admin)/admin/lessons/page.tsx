import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listLessonHistory,
  listTodayLessons,
} from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.lessons;

/**
 * Lessons (Phase 59, ADR-0064): a teacher's periods today with a Record button each, and lesson history with search.
 * Teachers (`lessons.record`) and readers (`lessons.read`); anyone else gets 404.
 */
export default async function LessonsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const records = can(access, "lessons.record");
  if (!records && !can(access, "lessons.read")) notFound();
  const db = getDb();
  const q = (await searchParams).q?.slice(0, 80) ?? "";
  const [on, today, history] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.lessons"),
    listTodayLessons(db, access),
    listLessonHistory(db, access, { q }),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title={m.title} description={m.intro} />
      {!on ? <Alert variant="info">{m.off}</Alert> : null}

      {records && on ? (
        <section aria-labelledby="today" className="flex flex-col gap-3">
          <h2 id="today" className="text-lg font-semibold">
            {m.today}
          </h2>
          {today.length === 0 ? (
            <p className="text-ink-muted">{m.todayNone}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {today.map((l) => (
                <li
                  key={l.slotId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-3 bg-surface"
                >
                  <span>
                    <span className="num text-sm">
                      {l.startsAt}–{l.endsAt}
                    </span>{" "}
                    <span className="font-medium">{l.groupLabel}</span> ·{" "}
                    {l.subjectName}
                    {l.covering ? (
                      <span className="text-sm text-ink-muted">
                        {" "}
                        ({m.covering})
                      </span>
                    ) : null}
                    {l.status ? (
                      <span className="ml-2 rounded-badge bg-sunken px-2 py-0.5 text-xs">
                        {m.status[l.status]}
                      </span>
                    ) : null}
                  </span>
                  <Link
                    href={
                      l.recordId
                        ? `/admin/lessons/${l.recordId}`
                        : `/admin/lessons/new?slot=${l.slotId}`
                    }
                    className={buttonClass("secondary")}
                  >
                    {l.recordId ? m.open : m.record}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/admin/lessons/new"
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {m.recordOther}
          </Link>
        </section>
      ) : null}

      <Link
        href="/admin/lessons/coverage"
        className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
      >
        {m.coverage}
      </Link>

      <section aria-labelledby="history" className="flex flex-col gap-3">
        <h2 id="history" className="text-lg font-semibold">
          {m.history}
        </h2>
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{m.search}</span>
            <input
              name="q"
              defaultValue={q}
              maxLength={80}
              className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
            />
          </label>
          <button type="submit" className={buttonClass("secondary")}>
            {m.searchButton}
          </button>
        </form>
        {history.length === 0 ? (
          <EmptyState title={m.historyNone} />
        ) : (
          <ul className="flex flex-col gap-2">
            {history.map((h) => (
              <li
                key={h.id}
                className="rounded-control border border-line p-3 bg-surface"
              >
                <Link href={`/admin/lessons/${h.id}`} className="underline">
                  {h.taughtOn} · {h.groupLabel} · {h.subjectName}
                </Link>{" "}
                <span className="text-sm text-ink-muted">
                  · {h.teacherName} · {m.status[h.status]}
                  {h.reviewed ? ` · ${m.reviewed}` : ""}
                </span>
                <p className="text-sm text-ink">{h.summary}</p>
                {h.concepts.length ? (
                  <p className="text-sm text-ink-muted">
                    {h.concepts.join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
