import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { CREATIVE_KINDS } from "@/lib/db/schema/student-experience";
import { messages } from "@/lib/messages";
import {
  CREATIVE_RESULTS,
  getExperiencePage,
} from "@/modules/education/experience";
import { requirePermission } from "@/modules/identity-access/context";
import {
  archiveTaskAction,
  choiceAction,
  resultAction,
  taskAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.experience;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";

/** What a class chooses from for one concept, and its optional creative tasks (Phase 72, ADR-0077). */
export default async function ExperiencePage({
  params,
  searchParams,
}: {
  params: Promise<{ conceptId: string }>;
  searchParams: Promise<{ group?: string; outcome?: string }>;
}) {
  const access = await requirePermission("insights.read");
  const { conceptId } = await params;
  const { group = "", outcome } = await searchParams;
  const page = await getExperiencePage(getDb(), access, group, conceptId);
  if (!page) notFound();
  const hidden = (
    <>
      <input type="hidden" name="groupKey" value={page.groupKey} />
      <input type="hidden" name="conceptId" value={page.conceptId} />
    </>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/insights/${page.conceptId}?group=${encodeURIComponent(page.groupKey)}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.title
            .replace("{group}", page.groupLabel)
            .replace("{concept}", page.conceptTitle)}
        </h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? (
        <Alert variant={outcome === "saved" ? "success" : "error"}>
          {outcome === "saved" ? m.saved : m.failed.replace("{error}", outcome)}
        </Alert>
      ) : null}
      <section aria-labelledby="choice" className="flex flex-col gap-3">
        <h2 id="choice" className="text-xl font-semibold">
          {m.choice}
        </h2>
        {page.activities.length === 0 ? (
          <p>{m.noActivities}</p>
        ) : page.canEdit ? (
          <form action={choiceAction} className="flex flex-col gap-2">
            {hidden}
            {page.activities.map((a) => (
              <label key={a.id} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="activityIds"
                  value={a.id}
                  defaultChecked={page.restricted && a.chosen}
                />
                {a.title} (
                {messages.activities.types[
                  a.type as keyof typeof messages.activities.types
                ] ?? a.type}
                )
              </label>
            ))}
            {page.restricted ? null : <p className="text-sm">{m.allOffered}</p>}
            <button type="submit" className={button}>
              {m.saveChoice}
            </button>
          </form>
        ) : (
          <ul className="list-disc pl-6">
            {page.activities
              .filter((a) => a.chosen)
              .map((a) => (
                <li key={a.id}>{a.title}</li>
              ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="creative" className="flex flex-col gap-3">
        <h2 id="creative" className="text-xl font-semibold">
          {m.creative}
        </h2>
        {page.tasks.length === 0 ? <p>{m.noTasks}</p> : null}
        {page.tasks.map((t) => (
          <article
            key={t.id}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
          >
            <h3 className="font-semibold">
              {m.kinds[t.kind]}: {t.title}
              {t.archived ? ` (${m.archived})` : ""}
            </h3>
            <p className="text-sm">{t.instructions}</p>
            <ul className="flex flex-col gap-2">
              {page.roster.map((c) => {
                const done = t.results.find(
                  (r) => r.enrollmentId === c.enrollmentId,
                );
                return (
                  <li key={c.enrollmentId} className="flex flex-col gap-1">
                    <span className="text-wrap-name text-sm font-medium">
                      {c.fullName}:{" "}
                      {done
                        ? m.results[done.status as keyof typeof m.results]
                        : m.notRecorded}
                    </span>
                    {page.canEdit && !t.archived ? (
                      <form
                        action={resultAction}
                        className="flex flex-wrap items-end gap-2"
                      >
                        {hidden}
                        <input type="hidden" name="taskId" value={t.id} />
                        <input
                          type="hidden"
                          name="enrollmentId"
                          value={c.enrollmentId}
                        />
                        <label className="flex flex-col gap-1 text-sm">
                          {m.result}
                          <select
                            name="result"
                            className={field}
                            defaultValue={done?.status ?? "reviewed"}
                          >
                            {CREATIVE_RESULTS.map((r) => (
                              <option key={r} value={r}>
                                {m.results[r]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-sm">
                          {m.comment}
                          <input
                            name="comment"
                            maxLength={500}
                            defaultValue={done?.comment ?? ""}
                            className={field}
                          />
                        </label>
                        <button type="submit" className={button}>
                          {m.record}
                          <span className="sr-only"> {c.fullName}</span>
                        </button>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {page.canEdit && !t.archived ? (
              <form action={archiveTaskAction}>
                {hidden}
                <input type="hidden" name="taskId" value={t.id} />
                <button type="submit" className={button}>
                  {m.archive}
                </button>
              </form>
            ) : null}
          </article>
        ))}
        {page.canEdit ? (
          <form
            action={taskAction}
            className="flex flex-col gap-3 border-t border-slate-300 pt-3"
          >
            {hidden}
            <label className="flex flex-col gap-1 text-sm">
              {m.kind}
              <select name="kind" className={field}>
                {CREATIVE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {m.kinds[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {m.taskTitle}
              <input name="title" maxLength={120} required className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {m.instructions}
              <textarea
                name="instructions"
                maxLength={800}
                rows={3}
                required
                className="rounded-md border border-slate-400 p-2"
              />
            </label>
            <button type="submit" className={button}>
              {m.addTask}
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
