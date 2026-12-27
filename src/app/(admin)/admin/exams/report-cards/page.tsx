import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import {
  HiddenButtonForm,
  TemplateForm,
} from "@/components/exams/report-card-forms";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listExaminations } from "@/modules/examinations";
import {
  cardParam,
  listCardChoices,
  listReportCardTemplates,
} from "@/modules/examinations/report-cards";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveTemplateAction,
  createTemplateAction,
} from "../report-card-actions";

export const dynamic = "force-dynamic";

const m = messages.reportCards;

/** Report cards (Phase 41): choose a card and a class or batch; term cards are set up here. */
export default async function ReportCardsPage() {
  const access = await requirePermission("exams.read");
  const db = getDb();
  const manage = can(access, "exams.manage");
  const [choices, templates, exams] = await Promise.all([
    listCardChoices(db, access),
    listReportCardTemplates(db, access),
    manage ? listExaminations(db, access) : Promise.resolve([]),
  ]);
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/exams", label: messages.exams.title }}
        title={m.title}
        description={m.intro}
      />
      <section aria-labelledby="choose-heading" className="flex flex-col gap-3">
        <h2 id="choose-heading" className="text-lg font-semibold">
          {m.choose}
        </h2>
        {choices.length === 0 ? (
          <EmptyState title={m.noChoices} body="" />
        ) : (
          <ul className="flex flex-col gap-3">
            {choices.map((c) => (
              <li
                key={cardParam(c.key)}
                className="rounded-control border border-line p-3 bg-surface"
              >
                <p className="text-wrap-name font-medium">
                  {c.title}
                  {c.isTerm ? ` · ${m.templates}` : ""}
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {c.groups.map((g) => (
                    <li key={g.groupKey}>
                      <Link
                        href={`/admin/exams/report-cards/view?card=${encodeURIComponent(cardParam(c.key))}&group=${encodeURIComponent(g.groupKey)}`}
                        className={buttonClass("secondary")}
                      >
                        {g.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="terms-heading" className="flex flex-col gap-3">
        <h2 id="terms-heading" className="text-lg font-semibold">
          {m.templates}
        </h2>
        <p className="text-ink-muted">{m.templatesIntro}</p>
        <ul className="flex flex-col gap-2">
          {templates.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line p-3 bg-surface"
            >
              <span>
                <span className="font-medium">{t.name}</span>
                <span className="block text-sm text-ink-muted">
                  {t.examinations.map((e) => e.name).join(" · ")}
                </span>
              </span>
              {manage ? (
                <HiddenButtonForm
                  action={archiveTemplateAction}
                  hidden={{ templateId: t.id }}
                  label={m.archive}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {manage && exams.length > 0 ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer font-medium">
              {m.newTemplate}
            </summary>
            <div className="mt-3">
              <TemplateForm
                action={createTemplateAction}
                exams={exams
                  .filter((e) => !e.archived)
                  .map((e) => ({
                    id: e.id,
                    label: `${e.name} · ${e.groupLabel} · ${e.branchName}`,
                  }))}
              />
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}
