import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listDueRetentionChecks,
  listInsightChoices,
} from "@/modules/education/insights";
import { openFormsFor } from "@/modules/education/impact";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { formatDay } from "@/modules/finance/format";

export const dynamic = "force-dynamic";

const m = messages.insights;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

const conceptHref = (conceptId: string, groupKey: string) =>
  `/admin/insights/${conceptId}?group=${encodeURIComponent(groupKey)}`;

/** Concepts taught in the person's classes and batches, with how much evidence there is (Phase 63). */
export default async function InsightsPage() {
  const access = await requirePermission("insights.read");
  const db = getDb();
  const [on, choices, due, forms] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.insights"),
    listInsightChoices(db, access),
    listDueRetentionChecks(db, access),
    // Phase 65: anonymous impact pilot forms for the classes this teacher has.
    can(access, "impact.respond")
      ? openFormsFor(db, access, "teacher")
      : Promise.resolve([]),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {forms.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{messages.impact.waiting}</h2>
          {forms.map((f) => (
            <Link
              key={f.id}
              href={`/admin/impact/feedback/${f.id}`}
              className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
            >
              {messages.impact.feedbackTitle.replace(
                "{title}",
                f.evaluationTitle,
              )}
            </Link>
          ))}
        </section>
      ) : null}
      {can(access, "insights.configure") ? (
        <Link
          href="/admin/insights/settings"
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.settings}
        </Link>
      ) : null}
      {!on ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <>
          {due.length ? (
            <section className="flex flex-col gap-2">
              <h2 className="text-lg font-semibold">{m.dueTitle}</h2>
              <ul className="flex flex-col gap-1">
                {due.map((d) => (
                  <li key={d.id}>
                    <Link
                      href={`${conceptHref(d.conceptId, d.groupKey)}#checks`}
                      className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                    >
                      {fill(m.dueLine, {
                        concept: d.conceptTitle,
                        group: d.groupLabel,
                        date: formatDay(d.dueOn),
                      })}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {choices.length === 0 ? (
            <EmptyState title={m.none} />
          ) : (
            <ul className="flex flex-col gap-3">
              {choices.map((c) => (
                <li key={`${c.groupKey}|${c.conceptId}`}>
                  <article className="flex flex-col gap-1 rounded-card border border-line bg-surface p-card shadow-card">
                    <h2 className="text-wrap-name text-lg font-semibold">
                      <Link
                        href={conceptHref(c.conceptId, c.groupKey)}
                        className="underline"
                      >
                        {fill(m.conceptTitle, {
                          concept: c.conceptTitle,
                          group: c.groupLabel,
                        })}
                      </Link>
                    </h2>
                    <p className="text-sm text-ink-muted">
                      {fill(m.choiceMeta, {
                        subject: c.subjectName,
                        evidence: c.evidence,
                      })}
                      {c.lastTaughtOn
                        ? ` · ${fill(m.lastTaught, { date: formatDay(c.lastTaughtOn) })}`
                        : ""}
                    </p>
                    {c.checksDue ? (
                      <p className="text-sm font-medium">
                        {fill(m.checksDueBadge, { count: c.checksDue })}
                      </p>
                    ) : null}
                  </article>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
