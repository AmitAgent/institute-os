import { OpenSessionForm } from "@/components/attendance/attendance-forms";
import { SessionCards } from "@/components/attendance/session-cards";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listMyAttendanceGroups,
  listMyRecentSessions,
  listSubmittedSessions,
  shiftDay,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation";
import { institutionToday } from "@/modules/staff";
import { openSessionAction } from "./actions";

const m = messages.attendance;

/** Attendance home (Phase 20A.2): a teacher opens a register for a group they teach and sees their recent ones. */
export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("attendance.read");
  const db = getDb();
  const [groups, recent, today] = await Promise.all([
    listMyAttendanceGroups(db, access),
    listMyRecentSessions(db, access),
    institutionToday(db, access.tenantId),
  ]);
  const reviews = can(access, "attendance.review");
  const query = await searchParams;
  const pick = (key: string, fallback: string) => {
    const value = query[key];
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : fallback;
  };
  const from = pick("from", shiftDay(today, -7));
  const to = pick("to", today);
  const branchId = typeof query.branch === "string" ? query.branch : "";
  const [submitted, branches] = reviews
    ? await Promise.all([
        listSubmittedSessions(db, access, { from, to, branchId }),
        can(access, "branches.read") ? listBranches(db, access) : [],
      ])
    : [[], []];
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
      {reviews ? (
        <section aria-labelledby="review" className="flex flex-col gap-3">
          <h2 id="review" className="text-lg font-semibold">
            {m.reviewHeading}
          </h2>
          <p className="text-slate-700">{m.reviewIntro}</p>
          <form
            method="get"
            className="flex flex-wrap items-end gap-3"
            aria-label={m.reviewHeading}
          >
            <label className="flex flex-col gap-1 text-sm font-medium">
              {m.from}
              <input
                type="date"
                name="from"
                defaultValue={from}
                className="min-h-11 rounded-md border border-slate-500 px-3 text-base"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {m.to}
              <input
                type="date"
                name="to"
                defaultValue={to}
                className="min-h-11 rounded-md border border-slate-500 px-3 text-base"
              />
            </label>
            {branches.length > 1 ? (
              <label className="flex flex-col gap-1 text-sm font-medium">
                {m.branch}
                <select
                  name="branch"
                  defaultValue={branchId}
                  className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base"
                >
                  <option value="">{m.allBranches}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button
              type="submit"
              className="min-h-11 rounded-md border border-slate-500 bg-white px-4 font-medium"
            >
              {m.filter}
            </button>
          </form>
          <SessionCards sessions={submitted} empty={m.reviewEmpty} showBranch />
        </section>
      ) : null}
    </div>
  );
}
