/**
 * The slot grid of a parent–teacher meeting sitting (Phase 51, ADR-0059). Pure functions: a slot starts at the
 * sitting's start plus a whole number of slot lengths and ends by the sitting's end. The database checks the same
 * rule (`ptm_slot_on_grid`).
 */

/** "09:00", "09:00:00" -> minutes since midnight, or null for anything else. */
export function minutesOf(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(time.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight -> "HH:MM". */
export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "09:00:00" -> "09:00" (a database `time`); anything unreadable is returned as it was. */
export function shortTime(time: string): string {
  const minutes = minutesOf(time);
  return minutes === null ? time : hhmm(minutes);
}

/** Every slot start ("HH:MM") of a sitting from `startsAt` to `endsAt` with slots of `slotMinutes`. */
export function slotTimes(
  startsAt: string,
  endsAt: string,
  slotMinutes: number,
): string[] {
  const start = minutesOf(startsAt);
  const end = minutesOf(endsAt);
  if (start === null || end === null || slotMinutes <= 0) return [];
  const out: string[] = [];
  for (let t = start; t + slotMinutes <= end; t += slotMinutes)
    out.push(hhmm(t));
  return out;
}

/** Whether `slot` is one of the sitting's slot starts. */
export function onGrid(
  startsAt: string,
  endsAt: string,
  slotMinutes: number,
  slot: string,
): boolean {
  const s = minutesOf(slot);
  return (
    s !== null && slotTimes(startsAt, endsAt, slotMinutes).includes(hhmm(s))
  );
}

/** "2026-12-21" -> "Mon, 21 Dec 2026" (a calendar day, not a moment: no time zone shift). */
export function formatMeetingDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
