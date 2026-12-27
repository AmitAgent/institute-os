import type { ClassChange } from "./cover";
import type { TimetablePeriod } from "./timetable";

/** What is on now, and what comes next (Phase 94), from a student's own published week. Pure: the caller loads it. */
export type NowNext = {
  now: TimetablePeriod[];
  /** The next start, today or on the next day with periods; two groups may start together. */
  next: { inDays: number; weekday: number; periods: TimetablePeriod[] } | null;
};

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** The day and the time of day in a time zone: "2026-08-24" and "09:05". */
export function clockIn(timeZone: string, at: Date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      dateStyle: "short",
      timeStyle: "short",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function nowAndNext(
  week: TimetablePeriod[],
  changes: ClassChange[],
  { day, time }: { day: string; time: string },
): NowNext {
  const on = (inDays: number) => {
    const date = addDays(day, inDays);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    const periods = week
      .filter((p) => p.weekday === weekday)
      .map((p) => {
        // The substitute, not the teacher who is away.
        const change = changes.find(
          (c) =>
            c.day === date &&
            c.startsAt === p.startsAt &&
            c.groupName === p.groupName &&
            c.subjectName === p.subjectName,
        );
        return change ? { ...p, teacherName: change.substituteName } : p;
      });
    return { weekday, periods };
  };
  const now = on(0).periods.filter(
    (p) => p.startsAt <= time && time < p.endsAt,
  );
  for (let inDays = 0; inDays <= 7; inDays += 1) {
    const { weekday, periods } = on(inDays);
    const later = periods
      .filter((p) => inDays > 0 || p.startsAt > time)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    if (later[0]) {
      const at = later[0].startsAt;
      return {
        now,
        next: {
          inDays,
          weekday,
          periods: later.filter((p) => p.startsAt === at),
        },
      };
    }
  }
  return { now, next: null };
}

/** Homework not yet past its due date: how many, and the nearest date. */
export function homeworkDue(
  items: { kind: string; dueOn: string | null }[],
  day: string,
): { count: number; nextOn: string | null } {
  const due = items
    .filter((i) => i.kind === "homework" && i.dueOn !== null && i.dueOn >= day)
    .map((i) => i.dueOn!)
    .sort();
  return { count: due.length, nextOn: due[0] ?? null };
}
