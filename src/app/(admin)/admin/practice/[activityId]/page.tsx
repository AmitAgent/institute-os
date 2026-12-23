import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getEntrySheet } from "@/modules/education/practice";
import { asNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { commentAction, enterAnswersAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.practice;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * Type in the answers from printed worksheets for one class or batch, and see who has handed in (Phase 62). The list
 * is alphabetical and shows only each child's own counts: never a ranking.
 */
export default async function PracticeEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requirePermission("practice.enter");
  const { activityId } = await params;
  const query = await searchParams;
  const [sheet, tenant] = await Promise.all([
    getEntrySheet(getDb(), access, activityId, query.group ?? ""),
    requireTenant(),
  ]);
  if (!sheet) notFound();
  const zone = tenant.settings.timezone;
  const notice = asNotice(query.notice ?? null);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/practice"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.adminTitle}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {fill(m.entryTitle, { title: sheet.title })}
        </h1>
        <p className="text-slate-700">{sheet.groupLabel}</p>
        <p className="text-slate-700">{m.entryIntro}</p>
      </div>
      {query.created !== undefined ? (
        <Alert variant="success">
          {fill(m.entryDone, {
            created: Number(query.created) || 0,
            already: Number(query.already) || 0,
            blank: Number(query.blank) || 0,
          })}
        </Alert>
      ) : null}
      {query.commented ? (
        <Alert variant="success">{m.commentSaved}</Alert>
      ) : null}
      {notice ? (
        <Alert variant="warning">
          {(m.notices as Record<string, string>)[notice]}
        </Alert>
      ) : null}
      <ol className="flex flex-col gap-1 text-sm">
        {sheet.questions.map((q) => (
          <li key={q.index} className="text-wrap-name">
            {q.index + 1}. {q.prompt}
            {q.options.length ? ` (${q.options.join(" / ")})` : ""}
          </li>
        ))}
      </ol>
      <form action={enterAnswersAction} className="flex flex-col gap-4">
        <input type="hidden" name="activityId" value={sheet.activityId} />
        <input type="hidden" name="group" value={sheet.groupKey} />
        <input type="hidden" name="batchKey" value={crypto.randomUUID()} />
        <input
          type="hidden"
          name="questionCount"
          value={sheet.questions.length}
        />
        {sheet.students.map((s) => (
          <fieldset
            key={s.enrollmentId}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
          >
            <legend className="text-wrap-name px-1 font-semibold">
              {s.fullName}
            </legend>
            <p className="text-sm text-slate-700">
              {m.entryStatus}:{" "}
              {s.lastAt && s.lastCounts
                ? fill(m.entryLast, {
                    count: s.handedIn,
                    date: formatDate(s.lastAt, zone),
                    understood: s.lastCounts.understood,
                    review: s.lastCounts.toReview,
                    again: s.lastCounts.notYet,
                  })
                : m.entryNever}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {sheet.questions.map((q) => (
                <label key={q.index} className="flex flex-col gap-1">
                  <span className="text-sm">{q.index + 1}</span>
                  <input
                    name={`a:${s.enrollmentId}:${q.index}`}
                    maxLength={1000}
                    className="min-h-11 rounded-md border border-slate-500 px-2"
                  />
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <Button type="submit" className="self-start">
          {m.entrySave}
        </Button>
      </form>
      {sheet.students.some((s) => s.lastAttemptId) ? (
        <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
          <h2 className="text-xl font-semibold">{m.commentLabel}</h2>
          {sheet.students
            .filter((s) => s.lastAttemptId)
            .map((s) => (
              <form
                key={s.lastAttemptId}
                action={commentAction}
                className="flex flex-col gap-2"
              >
                <input
                  type="hidden"
                  name="activityId"
                  value={sheet.activityId}
                />
                <input type="hidden" name="group" value={sheet.groupKey} />
                <input
                  type="hidden"
                  name="attemptId"
                  value={s.lastAttemptId!}
                />
                <label className="flex flex-col gap-1">
                  <span className="text-wrap-name text-sm font-medium">
                    {s.fullName} · {m.sourceLabels[s.lastSource!]}
                  </span>
                  {s.reflection
                    ? (["easy", "tricky", "next"] as const)
                        .filter((k) => s.reflection?.[k])
                        .map((k) => (
                          <span key={k} className="text-sm text-slate-700">
                            {messages.experience.reflect[k]}: {s.reflection![k]}
                          </span>
                        ))
                    : null}
                  <textarea
                    name="comment"
                    rows={2}
                    maxLength={600}
                    defaultValue={s.teacherComment ?? ""}
                    className="rounded-md border border-slate-500 p-2"
                  />
                </label>
                <Button
                  type="submit"
                  variant="secondary"
                  className="self-start"
                >
                  {m.commentSave}
                </Button>
              </form>
            ))}
        </section>
      ) : null}
    </div>
  );
}
