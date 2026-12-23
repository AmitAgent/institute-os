import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { SUPPORT_STEP_KINDS } from "@/lib/db/schema/support-paths";
import { messages } from "@/lib/messages";
import { listTemplates } from "@/modules/education/activities";
import { getSupportPath } from "@/modules/education/support";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  addStepAction,
  archivePathAction,
  draftGuidanceAction,
  guidanceAction,
  removeStepAction,
  reviewPathAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.supportPaths;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";

/** One support path: its steps, and while a draft, adding steps, guidance and review. Works without AI. */
export default async function SupportPathPage({
  params,
  searchParams,
}: {
  params: Promise<{ pathId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("insights.read");
  const { pathId } = await params;
  const { outcome } = await searchParams;
  const db = getDb();
  const path = await getSupportPath(db, access, pathId);
  if (!path) notFound();
  const edit = path.status === "draft" && can(access, "activities.manage");
  const templates = await listTemplates(db, access);
  const good = outcome === "saved" || outcome?.startsWith("drafted:");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/support-paths"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.pathTitle.replace("{concept}", path.conceptTitle)}
        </h1>
        <p className="text-slate-700">{m.statuses[path.status]}</p>
      </div>
      {outcome ? (
        <Alert variant={good ? "success" : "error"}>
          {good ? m.saved : m.failed.replace("{error}", outcome)}
        </Alert>
      ) : null}
      {path.status === "reviewed" ? (
        <Alert variant="info">{m.reviewedNote}</Alert>
      ) : null}
      {path.steps.length === 0 ? (
        <p>{m.noSteps}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {path.steps.map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
            >
              <p className="font-medium">
                {s.position}. {m.kinds[s.kind]}
              </p>
              <p className="text-sm">
                {s.activityTitle} ({s.activityConcept})
              </p>
              {edit ? (
                <>
                  <form action={guidanceAction} className="flex flex-col gap-2">
                    <input type="hidden" name="pathId" value={path.id} />
                    <input type="hidden" name="stepId" value={s.id} />
                    <label className="flex flex-col gap-1 text-sm">
                      {m.guidance}
                      <textarea
                        name="guidance"
                        defaultValue={s.guidance}
                        maxLength={400}
                        rows={2}
                        className="rounded-md border border-slate-400 p-2"
                      />
                    </label>
                    {s.guidanceFromAi ? (
                      <p className="text-sm">{m.fromAi}</p>
                    ) : null}
                    <button type="submit" className={button}>
                      {m.saveGuidance}
                    </button>
                  </form>
                  <form action={removeStepAction}>
                    <input type="hidden" name="pathId" value={path.id} />
                    <input type="hidden" name="stepId" value={s.id} />
                    <button type="submit" className={button}>
                      {m.remove}
                    </button>
                  </form>
                </>
              ) : s.guidance ? (
                <p className="text-sm text-slate-700">{s.guidance}</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {edit ? (
        <section aria-labelledby="add" className="flex flex-col gap-3">
          <h2 id="add" className="text-xl font-semibold">
            {m.addStep}
          </h2>
          {path.activityChoices.length === 0 ? (
            <p>{m.noActivities}</p>
          ) : (
            <form action={addStepAction} className="flex flex-col gap-3">
              <input type="hidden" name="pathId" value={path.id} />
              <label className="flex flex-col gap-1 text-sm">
                {m.kind}
                <select name="kind" className={field}>
                  {SUPPORT_STEP_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {m.kinds[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {m.activity}
                <select name="activityId" className={field}>
                  {path.activityChoices.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.conceptTitle})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {m.guidance}
                <textarea
                  name="guidance"
                  maxLength={400}
                  rows={2}
                  className="rounded-md border border-slate-400 p-2"
                />
              </label>
              <button type="submit" className={button}>
                {m.addStep}
              </button>
            </form>
          )}
          <div className="flex flex-wrap gap-3">
            <form action={draftGuidanceAction}>
              <input type="hidden" name="pathId" value={path.id} />
              <button type="submit" className={button}>
                {m.draftAi}
              </button>
            </form>
            <form action={reviewPathAction}>
              <input type="hidden" name="pathId" value={path.id} />
              <button
                type="submit"
                className="min-h-11 rounded-md bg-slate-900 px-4 font-medium text-white"
              >
                {m.review}
              </button>
            </form>
          </div>
        </section>
      ) : null}
      {path.status !== "archived" && can(access, "activities.manage") ? (
        <form action={archivePathAction}>
          <input type="hidden" name="pathId" value={path.id} />
          <button type="submit" className={button}>
            {m.archive}
          </button>
        </form>
      ) : null}
      {templates.length ? (
        <section aria-labelledby="templates" className="flex flex-col gap-2">
          <h2 id="templates" className="text-lg font-semibold">
            {m.templates}
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {templates.map((t) => (
              <li key={t.id}>
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 underline">
                    {t.name}
                  </summary>
                  <pre className="whitespace-pre-wrap font-sans">{t.body}</pre>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
