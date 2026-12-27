import { ButtonLink } from "@/components/ui/button";
import type { NowNext } from "@/modules/student-portal";
import { cn } from "@/lib/cn";
import { Card, cardClass } from "@/components/ui/card";
import { messages } from "@/lib/messages";
import type { ClassChange } from "@/modules/student-portal/cover";
import type { TimetablePeriod } from "@/modules/student-portal/timetable";

const m = messages.studentPortal;

/** Rooms are usually named "Room 8" or "Computer Lab"; only a bare number needs the word. */
const roomLabel = (name: string | null) =>
  name && /^\d/.test(name) ? m.room.replace("{name}", name) : name;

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

function Period({ p }: { p: TimetablePeriod }) {
  return (
    <>
      <p className="num font-medium">
        {p.startsAt}–{p.endsAt} · {p.subjectName ?? p.groupName}
      </p>
      <p className="text-sm text-ink-muted">
        {[
          p.groupName,
          p.teacherName ? m.with.replace("{name}", p.teacherName) : null,
          roomLabel(p.roomName),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </>
  );
}

/** The period going on and the one after it, with the way to the whole week. */
export function NowNextCard({
  title,
  value,
}: {
  title: string;
  value: NowNext;
}) {
  const { now, next } = value;
  return (
    <Card
      title={title}
      aside={
        <ButtonLink href="/student/timetable" variant="secondary">
          {m.openTimetable}
        </ButtonLink>
      }
    >
      {now.length === 0 && !next ? (
        <p>{m.timetableNone}</p>
      ) : (
        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-control border border-brand bg-brand-soft p-3">
            <dt className="text-sm font-semibold text-brand">{m.now}</dt>
            {now.length === 0 ? <dd>{m.noneNow}</dd> : null}
            {now.map((p, i) => (
              <dd key={i}>
                <Period p={p} />
              </dd>
            ))}
          </div>
          <div className="flex flex-col gap-1 rounded-control border border-line p-3">
            <dt className="text-sm font-semibold text-ink-muted">
              {m.next}
              {next && next.inDays > 0 ? ` · ${m.weekdays[next.weekday]}` : ""}
            </dt>
            {next ? (
              next.periods.map((p, i) => (
                <dd key={i}>
                  <Period p={p} />
                </dd>
              ))
            ) : (
              <dd>{m.noneNext}</dd>
            )}
          </div>
        </dl>
      )}
    </Card>
  );
}

export function PeriodList({ periods }: { periods: TimetablePeriod[] }) {
  return (
    <ul className={cn(cardClass, "flex flex-col divide-y divide-line py-1")}>
      {periods.map((p, i) => (
        <li key={i} className="py-row">
          <Period p={p} />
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
      className="flex flex-col gap-2 rounded-card border border-warning-line bg-warning-soft p-4"
    >
      <h2 id="class-changes" className="text-lg font-semibold">
        {m.changesHeading}
      </h2>
      <p className="text-sm text-ink-muted">{m.changesIntro}</p>
      <ul className="flex flex-col gap-2">
        {changes.map((c, i) => (
          <li key={i}>
            <p className="font-medium">
              {m.weekdays[c.weekday]} {formatDay(c.day)} · {c.startsAt}–
              {c.endsAt} · {c.subjectName ?? c.groupName}
            </p>
            <p className="text-sm text-ink-muted">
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
