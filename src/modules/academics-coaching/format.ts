/**
 * Pure helpers for weekly timings (Phase 13A). The screens let a person type one timing per line, for example
 * "Mon, Wed, Fri 07:00-08:30 Room A"; this turns that text into slots and back. No database, no React.
 */
export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type SlotText = {
  weekday: number;
  startsAt: string;
  endsAt: string;
  room?: string;
};

const DAY_LOOKUP: Record<string, number> = {};
WEEKDAY_NAMES.forEach((name, index) => {
  DAY_LOOKUP[name.toLowerCase()] = index + 1;
  DAY_LOOKUP[name.slice(0, 3).toLowerCase()] = index + 1;
});
DAY_LOOKUP["tues"] = 2;
DAY_LOOKUP["thur"] = 4;
DAY_LOOKUP["thurs"] = 4;

const LINE =
  /^([A-Za-z][A-Za-z,\s]*?)\s+(\d{1,2}:\d{2})\s*(?:-|–|to)\s*(\d{1,2}:\d{2})(?:\s+(.+))?$/;

const pad = (time: string) => (time.length === 4 ? `0${time}` : time);

export type ParsedSlots =
  | { ok: true; slots: SlotText[] }
  | { ok: false; line: number; problem: string };

/** One line may name several days; each day becomes its own slot. Blank lines are ignored. */
export function parseSlotLines(text: string): ParsedSlots {
  const slots: SlotText[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!.trim();
    if (raw === "") continue;
    const match = LINE.exec(raw);
    if (!match) {
      return {
        ok: false,
        line: index + 1,
        problem: "Use the form: Mon, Wed 07:00-08:30 Room A",
      };
    }
    const days = match[1]!.split(/[\s,]+/).filter(Boolean);
    const startsAt = pad(match[2]!);
    const endsAt = pad(match[3]!);
    const room = match[4]?.trim();
    for (const day of days) {
      const weekday = DAY_LOOKUP[day.toLowerCase()];
      if (!weekday) {
        return {
          ok: false,
          line: index + 1,
          problem: `“${day}” is not a day of the week.`,
        };
      }
      slots.push({ weekday, startsAt, endsAt, ...(room ? { room } : {}) });
    }
  }
  return { ok: true, slots };
}

/** The slots as editable text, one slot per line, oldest weekday first. */
export function formatSlotLines(
  slots: {
    weekday: number;
    startsAt: string;
    endsAt: string;
    room?: string | null;
  }[],
): string {
  return [...slots]
    .sort(
      (a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt),
    )
    .map(
      (s) =>
        `${WEEKDAY_SHORT[s.weekday - 1]} ${s.startsAt}-${s.endsAt}${s.room ? ` ${s.room}` : ""}`,
    )
    .join("\n");
}

/** A short one-line summary for lists, such as "Mon, Wed 07:00-08:30; Sat 10:00-12:00". */
export function summariseSlots(
  slots: { weekday: number; startsAt: string; endsAt: string }[],
): string {
  const groups = new Map<string, number[]>();
  for (const s of [...slots].sort((a, b) => a.weekday - b.weekday)) {
    const key = `${s.startsAt}-${s.endsAt}`;
    groups.set(key, [...(groups.get(key) ?? []), s.weekday]);
  }
  return [...groups.entries()]
    .map(
      ([time, days]) =>
        `${days.map((d) => WEEKDAY_SHORT[d - 1]).join(", ")} ${time}`,
    )
    .join("; ");
}
