import Link from "next/link";
import { RoomForm, PeriodForm } from "@/components/timetable/timetable-forms";
import { SlotList } from "@/components/timetable/slot-list";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  listBranchTimetableSetup,
  listMyWeek,
  listPlannerBranches,
  listTimetableGroups,
} from "@/modules/timetable";
import { addPeriodAction, addRoomAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.timetablePlan;

/** Timetable home (Phase 24A.2): my week, the classes and batches I may open, and (planners) rooms and periods. */
export default async function TimetablePage() {
  const access = await requirePermission("timetable.read");
  const db = getDb();
  const [week, groups, branches] = await Promise.all([
    listMyWeek(db, access),
    listTimetableGroups(db, access),
    listPlannerBranches(db, access),
  ]);
  const setups = await Promise.all(
    branches.map(async (b) => ({
      branch: b,
      ...(await listBranchTimetableSetup(db, access, b.value)),
    })),
  );
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
        {can(access, "syllabus.manage") ? (
          <Link
            href="/admin/timetable/syllabus"
            className="mt-2 inline-flex min-h-11 items-center underline"
          >
            {m.syllabusLink}
          </Link>
        ) : null}
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.myWeek}</h2>
        {week.length === 0 ? (
          <p className="text-slate-700">{m.myWeekNone}</p>
        ) : (
          <SlotList slots={week} showGroup />
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.groups}</h2>
        {groups.length === 0 ? (
          <EmptyState title={m.groupsNone} />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {groups.map((g) => (
              <li key={g.key}>
                <Link
                  href={`/admin/timetable/${encodeURIComponent(g.key)}`}
                  className="text-wrap-name flex min-h-11 items-center rounded-md border border-slate-300 px-3 hover:bg-slate-50"
                >
                  {g.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {can(access, "timetable.manage") && branches.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-xl font-semibold">{m.setup}</h2>
            <p className="mt-1 text-slate-700">{m.setupIntro}</p>
          </div>
          <ul className="flex flex-col gap-2">
            {setups.map((s) => (
              <li
                key={s.branch.value}
                className="rounded-md border border-slate-300 p-3 text-sm"
              >
                <p className="font-semibold">{s.branch.label}</p>
                <p>
                  {s.rooms.length
                    ? m.rooms.replace(
                        "{list}",
                        s.rooms.map((r) => r.label).join(", "),
                      )
                    : m.noRooms}
                </p>
                <p>
                  {s.periods.length
                    ? m.periods.replace(
                        "{list}",
                        s.periods
                          .map((p) => `${p.label} ${p.startsAt}–${p.endsAt}`)
                          .join(", "),
                      )
                    : m.noPeriods}
                </p>
              </li>
            ))}
          </ul>
          <div className="grid gap-6 md:grid-cols-2">
            <RoomForm action={addRoomAction} branches={branches} />
            <PeriodForm action={addPeriodAction} branches={branches} />
          </div>
        </section>
      ) : null}
    </div>
  );
}
