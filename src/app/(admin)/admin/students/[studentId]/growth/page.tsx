import Link from "next/link";
import { notFound } from "next/navigation";
import { dayLabel } from "@/components/continuity/history-list";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listRubrics, listStudentSnapshots } from "@/modules/growth-profile";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff";
import { startSnapshotAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.growthProfile;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

/** A student's growth profiles for their teachers and reviewers (Phase 70); anyone else gets 404. */
export default async function StudentGrowthPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("growth.record");
  const { studentId } = await params;
  const { outcome } = await searchParams;
  const db = getDb();
  if (!(await isFeatureEnabled(db, access.tenantId, "students.growth")))
    return <Alert variant="info">{m.off}</Alert>;
  const found = await listStudentSnapshots(db, access, studentId);
  if (!found) notFound();
  const [rubrics, today] = await Promise.all([
    listRubrics(db, access),
    institutionToday(db, access.tenantId),
  ]);
  const monthAgo = new Date(`${today}T00:00:00Z`);
  monthAgo.setUTCMonth(monthAgo.getUTCMonth() - 1);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/students/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {found.fullName}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.studentTitle.replace("{name}", found.fullName)}
        </h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? <Alert variant="error">{outcome}</Alert> : null}
      {found.snapshots.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {found.snapshots.map((s) => (
            <li key={s.id}>
              <Link
                href={`/admin/students/${studentId}/growth/${s.id}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-2 underline"
              >
                {m.period
                  .replace("{from}", dayLabel(s.periodStart))
                  .replace("{to}", dayLabel(s.periodEnd))}{" "}
                · {s.rubricName} · {m.statuses[s.status]}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rubrics.length ? (
        <section aria-labelledby="start" className="flex flex-col gap-3">
          <h2 id="start" className="text-xl font-semibold">
            {m.start}
          </h2>
          <form action={startSnapshotAction} className="flex flex-col gap-3">
            <input type="hidden" name="studentId" value={studentId} />
            <label className="flex flex-col gap-1 text-sm">
              {m.rubric}
              <select name="rubricId" required className={field}>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.appliesTo})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-col gap-1 text-sm">
                {m.periodStart}
                <input
                  type="date"
                  name="periodStart"
                  required
                  defaultValue={monthAgo.toISOString().slice(0, 10)}
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {m.periodEnd}
                <input
                  type="date"
                  name="periodEnd"
                  required
                  defaultValue={today}
                  className={field}
                />
              </label>
            </div>
            <button
              type="submit"
              className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
            >
              {m.start}
            </button>
          </form>
        </section>
      ) : (
        <p>{m.noRubrics}</p>
      )}
    </div>
  );
}
