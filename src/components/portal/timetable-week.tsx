import { messages } from "@/lib/messages";
import type { ClassChange } from "@/modules/student-portal/cover";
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

/** Periods a substitute takes in the next days (Phase 50). Nothing when there are none. */
export function ClassChanges({ changes }: { changes: ClassChange[] }) {
  if (changes.length === 0) return null;
  return (
    <section
      aria-labelledby="class-changes"
      className="flex flex-col gap-2 rounded-md border border-amber-400 bg-amber-50 p-4"
    >
      <h2 id="class-changes" className="text-lg font-semibold">
        {m.changesHeading}
      </h2>
      <p className="text-sm text-slate-700">{m.changesIntro}</p>
      <ul className="flex flex-col gap-2">
        {changes.map((c, i) => (
          <li key={i}>
            <p className="font-medium">
              {m.weekdays[c.weekday]} {formatDay(c.day)} · {c.startsAt}–
              {c.endsAt} · {c.subjectName ?? c.groupName}
            </p>
            <p className="text-sm text-slate-700">
              {c.groupName} · {m.changeBy.replace("{name}", c.substituteName)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const formatDay = (day: string) => {
  const [y, mo, d] = day.split("-").map(Number);
  if (!y || !mo || !d) return day;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, mo - 1, d)));
};
