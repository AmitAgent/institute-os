import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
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
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const button = buttonClass("secondary", "self-start");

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
      <PageHeader
        back={{
          href: `/admin/insights/${page.conceptId}?group=${encodeURIComponent(page.groupKey)}`,
          label: m.back,
        }}
        title={m.title
          .replace("{group}", page.groupLabel)
          .replace("{concept}", page.conceptTitle)}
        description={m.intro}
      />
      {outcome ? (
        <Alert variant={outcome === "saved" ? "success" : "error"}>
          {outcome === "saved" ? m.saved : m.failed.replace("{error}", outcome)}
        </Alert>
      ) : null}
      <section aria-labelledby="choice" className="flex flex-col gap-3">
        <h2 id="choice" className="text-lg font-semibold">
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
        <h2 id="creative" className="text-lg font-semibold">
          {m.creative}
        </h2>
        {page.tasks.length === 0 ? <p>{m.noTasks}</p> : null}
        {page.tasks.map((t) => (
          <article
            key={t.id}
            className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card"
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
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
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
                className="rounded-control border border-line-strong p-2 bg-surface"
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
