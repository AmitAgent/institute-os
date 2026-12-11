import { OpenSessionForm } from "@/components/attendance/attendance-forms";
import { SessionCards } from "@/components/attendance/session-cards";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listMyAttendanceGroups,
  listMyRecentSessions,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday } from "@/modules/staff";
import { openSessionAction } from "./actions";

const m = messages.attendance;

/** Attendance home (Phase 20A.2): a teacher opens a register for a group they teach and sees their recent ones. */
export default async function AttendancePage() {
  const access = await requirePermission("attendance.read");
  const db = getDb();
  const [groups, recent, today] = await Promise.all([
    listMyAttendanceGroups(db, access),
    listMyRecentSessions(db, access),
    institutionToday(db, access.tenantId),
  ]);
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      <section aria-labelledby="take" className="flex flex-col gap-3">
        <h2 id="take" className="text-lg font-semibold">
          {m.takeHeading}
        </h2>
        {groups.length === 0 ? (
          <EmptyState title={m.noGroups} body="" />
        ) : (
          <OpenSessionForm
            action={openSessionAction}
            groups={groups.map((g) => ({ value: g.key, label: g.label }))}
            today={today}
          />
        )}
      </section>
      {groups.length > 0 ? (
        <section aria-labelledby="recent" className="flex flex-col gap-3">
          <h2 id="recent" className="text-lg font-semibold">
            {m.recentHeading}
          </h2>
          <SessionCards sessions={recent} empty={m.recentEmpty} />
        </section>
      ) : null}
    </div>
  );
}
