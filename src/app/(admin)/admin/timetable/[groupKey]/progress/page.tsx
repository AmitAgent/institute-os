import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/exams/exam-parts";
import { ProgressForm } from "@/components/timetable/timetable-forms";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getGroupProgress, parseTimetableGroupKey } from "@/modules/timetable";
import { recordProgressAction } from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.timetablePlan;
const tone = {
  planned: "slate",
  in_progress: "amber",
  completed: "green",
} as const;

/**
 * A class's or batch's lesson progress (Phase 24B): completed units per subject, and a status form on each unit of
 * the subjects this teacher teaches there. Planners in the branch read it; anyone else gets 404.
 */
export default async function GroupProgressPage({
  params,
}: {
  params: Promise<{ groupKey: string }>;
}) {
  const access = await requirePermission("timetable.read");
  const group = parseTimetableGroupKey(
    decodeURIComponent((await params).groupKey),
  );
  if (!group) notFound();
  const view = await getGroupProgress(getDb(), access, group);
  if (!view) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/timetable/${encodeURIComponent(view.groupKey)}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div>
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.progressTitle.replace("{group}", view.groupLabel)}
        </h1>
        <p className="mt-1 text-slate-700">{m.progressIntro}</p>
      </div>
      {view.subjects.length === 0 ? (
        <EmptyState title={m.progressNone} />
      ) : (
        view.subjects.map((s) => (
          <section key={s.subjectId} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">
              {s.subjectName}{" "}
              <span className="text-base font-normal text-slate-700">
                ·{" "}
                {m.progressCount
                  .replace("{done}", String(s.completed))
                  .replace("{total}", String(s.total))}
              </span>
            </h2>
            <ol className="flex flex-col gap-2">
              {s.units.map((u) => (
                <li
                  key={u.id}
                  className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-wrap-name font-medium">
                      {u.title}
                    </span>
                    <Badge tone={tone[u.status]}>
                      {m.progressStatus[u.status]}
                    </Badge>
                    {u.completedOn ? (
                      <span className="text-sm text-slate-700">
                        {m.completedOn.replace("{date}", u.completedOn)}
                      </span>
                    ) : null}
                  </span>
                  {u.note ? (
                    <p className="text-sm text-slate-700">{u.note}</p>
                  ) : null}
                  {s.canRecord ? (
                    <ProgressForm
                      action={recordProgressAction}
                      group={view.groupKey}
                      unitId={u.id}
                      unitTitle={u.title}
                      status={u.status}
                      note={u.note}
                    />
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  );
}
