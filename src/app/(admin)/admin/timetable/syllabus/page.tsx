import Link from "next/link";
import { UnitForm } from "@/components/timetable/timetable-forms";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listSyllabi } from "@/modules/timetable";
import { addUnitAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.timetablePlan;

/** Syllabus units per subject, in teaching order (Phase 24B). Planners only. */
export default async function SyllabusPage() {
  const access = await requirePermission("syllabus.manage");
  const syllabi = await listSyllabi(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/timetable"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{m.syllabusTitle}</h1>
        <p className="mt-1 text-slate-700">{m.syllabusIntro}</p>
      </div>
      {syllabi.length === 0 ? (
        <EmptyState title={m.syllabusNone} />
      ) : (
        syllabi.map((s) => (
          <section
            key={s.subjectId}
            className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
          >
            <h2 className="text-wrap-name text-lg font-semibold">
              {s.subjectName}
            </h2>
            {s.units.length === 0 ? (
              <p className="text-slate-700">{m.unitsNone}</p>
            ) : (
              <ol className="list-decimal pl-6">
                {s.units.map((u) => (
                  <li key={u.id} className="text-wrap-name">
                    {u.title}
                  </li>
                ))}
              </ol>
            )}
            <UnitForm action={addUnitAction} subjectId={s.subjectId} />
          </section>
        ))
      )}
    </div>
  );
}
