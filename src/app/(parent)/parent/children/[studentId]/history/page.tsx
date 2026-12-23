import Link from "next/link";
import { notFound } from "next/navigation";
import {
  HistoryFilters,
  HistoryList,
  canHandIn,
  dayLabel,
} from "@/components/continuity/history-list";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myChildLearningHistory } from "@/modules/parent-portal";
import { handInForChildAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.continuity;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** One child's learning history for a linked guardian with homework access (Phase 69). No staff notes. */
export default async function ChildHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const query = await searchParams;
  const history = await myChildLearningHistory(getDb(), access, studentId, {
    subjectId: one(query.subject) || undefined,
    from: one(query.from) || undefined,
    to: one(query.to) || undefined,
    since: one(query.since) === "last_class" ? "last_class" : undefined,
  });
  if (!history) notFound();
  const handIn = one(query.handin);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {history.student.fullName}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.childTitle.replace("{name}", history.student.fullName)}
        </h1>
        <p className="text-slate-700">{m.familyIntro}</p>
      </div>
      {handIn ? (
        <Alert variant={handIn === "done" ? "success" : "error"}>
          {handIn === "done" ? m.handedIn : m.handInFailed}
        </Alert>
      ) : null}
      <HistoryFilters
        subjects={history.subjects}
        subjectId={history.subjectId}
        from={history.from}
        to={history.to}
        since={!!history.since}
      />
      <p className="text-sm text-slate-700">
        {m.period
          .replace("{from}", dayLabel(history.from))
          .replace("{to}", dayLabel(history.to))}
      </p>
      <HistoryList
        entries={history.entries}
        action={(e) =>
          canHandIn(e) ? (
            <form
              action={handInForChildAction}
              className="mt-1 flex flex-col gap-2"
            >
              <input type="hidden" name="studentId" value={studentId} />
              <input type="hidden" name="itemId" value={e.itemId} />
              <label className="flex flex-col gap-1 text-sm">
                {m.handInNote}
                <input
                  name="note"
                  maxLength={500}
                  defaultValue={e.note}
                  className="min-h-11 rounded-md border border-slate-400 px-2"
                />
              </label>
              <button
                type="submit"
                className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
              >
                {m.handIn}
              </button>
            </form>
          ) : null
        }
      />
    </div>
  );
}
