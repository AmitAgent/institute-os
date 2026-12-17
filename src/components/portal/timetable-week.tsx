import { messages } from "@/lib/messages";
import type { TimetablePeriod } from "@/modules/student-portal/timetable";

const m = messages.studentPortal;

/** A week of periods, one list per weekday that has any. Plain lists: readable on a phone and by a screen reader. */
export function TimetableWeek({ periods }: { periods: TimetablePeriod[] }) {
  if (periods.length === 0) return <p>{m.timetableNone}</p>;
  const days = [...new Set(periods.map((p) => p.weekday))].sort();
  return (
    <div className="flex flex-col gap-4">
      {days.map((d) => (
        <section
          key={d}
          aria-labelledby={`day-${d}`}
          className="flex flex-col gap-2"
        >
          <h2 id={`day-${d}`} className="text-lg font-semibold">
            {m.weekdays[d]}
          </h2>
          <PeriodList periods={periods.filter((p) => p.weekday === d)} />
        </section>
      ))}
    </div>
  );
}

export function PeriodList({ periods }: { periods: TimetablePeriod[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {periods.map((p, i) => (
        <li key={i} className="rounded-md border border-slate-300 p-3">
          <p className="font-medium">
            {p.startsAt}–{p.endsAt} · {p.subjectName ?? p.groupName}
          </p>
          <p className="text-sm text-slate-700">
            {[
              p.groupName,
              p.teacherName ? m.with.replace("{name}", p.teacherName) : null,
              p.roomName ? m.room.replace("{name}", p.roomName) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
