import Link from "next/link";
import { StaffMarkForm } from "@/components/staff/leave-forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday, staffAttendanceRegister } from "@/modules/staff";
import { markStaffAttendanceAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.leave;

/** Staff attendance for one day (Phase 44, `staff_attendance.mark`). */
export default async function StaffAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>;
}) {
  const access = await requirePermission("staff_attendance.mark");
  const db = getDb();
  const today = await institutionToday(db, access.tenantId);
  const q = await searchParams;
  const day =
    q.day && /^\d{4}-\d{2}-\d{2}$/.test(q.day) && q.day <= today
      ? q.day
      : today;
  const register = await staffAttendanceRegister(db, access, day);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/leave"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.attendanceTitle}</h1>
      <p className="text-slate-700">{m.attendanceIntro}</p>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.day}
          <input
            type="date"
            name="day"
            max={today}
            defaultValue={day}
            className="min-h-11 rounded-md border border-slate-400 px-3"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
        >
          {m.show}
        </button>
      </form>
      <ul className="flex flex-col gap-3">
        {register.map((r) => (
          <li
            key={r.staffId}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
          >
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.name}</span>
              <span className="rounded bg-slate-100 px-2 text-sm">
                {r.status
                  ? m.attendanceStatuses[r.status]
                  : r.onLeave
                    ? m.onLeave
                    : m.unmarked}
              </span>
              {r.selfMarked ? (
                <span className="text-sm text-slate-600">({m.selfMarked})</span>
              ) : null}
              {r.note ? <span className="text-sm">{r.note}</span> : null}
            </p>
            <StaffMarkForm
              action={markStaffAttendanceAction}
              staffId={r.staffId}
              day={day}
              status={r.status ?? (r.onLeave ? "leave" : "present")}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
