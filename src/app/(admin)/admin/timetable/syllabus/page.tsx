import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: "/admin/timetable", label: m.back }}
        title={m.syllabusTitle}
        description={m.syllabusIntro}
      />
      {syllabi.length === 0 ? (
        <EmptyState title={m.syllabusNone} />
      ) : (
        syllabi.map((s) => (
          <section
            key={s.subjectId}
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
          >
            <h2 className="text-wrap-name text-lg font-semibold">
              {s.subjectName}
            </h2>
            {s.units.length === 0 ? (
              <p className="text-ink-muted">{m.unitsNone}</p>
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
