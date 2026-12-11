import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChild, getMyChildAttendance } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

const TONE = {
  present: "border-green-700 bg-green-50 text-green-900",
  absent: "border-red-700 bg-red-50 text-red-900",
  late: "border-amber-700 bg-amber-50 text-amber-950",
  leave: "border-slate-500 bg-slate-100 text-slate-900",
} as const;

/**
 * One child's attendance (Phase 21A.2): submitted sessions only, the last 60 days, through the child access layer.
 * Another family's child, an unknown or malformed id are all "not found"; a link without attendance says so.
 */
export default async function ChildAttendancePage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const db = getDb();
  const child = await getMyChild(db, access, studentId);
  if (!child) notFound();
  const attendance = await getMyChildAttendance(db, access, child.studentId);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/parent/children/${child.studentId}`}
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToChild.replace("{name}", child.fullName)}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.attendanceTitle.replace("{name}", child.fullName)}
      </h1>
      {!attendance ? (
        <Alert variant="info">{m.attendanceNotShared}</Alert>
      ) : (
        <>
          <p className="text-slate-700">
            {m.attendanceRange
              .replace("{from}", formatDay(attendance.from))
              .replace("{to}", formatDay(attendance.to))}
          </p>
          {attendance.enrollments.length === 0 ? (
            <p>{m.noEnrollments}</p>
          ) : null}
          {attendance.enrollments.map((e) => (
            <section
              key={e.enrollmentId}
              aria-label={`${e.branchName} · ${e.programName}`}
              className="flex flex-col gap-3 border-t border-slate-300 pt-4"
            >
              <h2 className="text-lg font-semibold">
                {e.branchName} · {e.programName}
              </h2>
              <p className="text-sm text-slate-700">
                {m.attendanceSummary
                  .replace("{present}", String(e.counts.present))
                  .replace("{absent}", String(e.counts.absent))
                  .replace("{late}", String(e.counts.late))
                  .replace("{leave}", String(e.counts.leave))}
              </p>
              {e.days.length === 0 ? (
                <p>{m.attendanceNone}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {e.days.map((day, index) => (
                    <li
                      key={`${day.date}-${day.sessionLabel}-${index}`}
                      className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 px-3 py-2"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium">
                          {formatDay(day.date)}
                        </span>
                        <span className="text-sm text-slate-700">
                          {day.groupLabel} · {day.sessionLabel}
                        </span>
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-sm font-medium ${TONE[day.status]}`}
                      >
                        {m.attendanceStatus[day.status]}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
