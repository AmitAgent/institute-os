/**
 * Quiet hours in the institute's time zone (Phase 25B.1, ADR-0032). "21:00" to "07:00" wraps past midnight. A message
 * that falls inside is deferred to the end of quiet hours, never dropped.
 */
const toMinutes = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Minutes after local midnight of `at` in `timeZone`. */
export function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

export function inQuietHours(
  minute: number,
  start: string,
  end: string,
): boolean {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return false;
  return s < e ? minute >= s && minute < e : minute >= s || minute < e;
}

/** When quiet hours end, or null when `at` is not inside them. */
export function quietUntil(
  at: Date,
  timeZone: string,
  start: string,
  end: string,
): Date | null {
  const minute = localMinutes(at, timeZone);
  if (!inQuietHours(minute, start, end)) return null;
  const wait = (toMinutes(end) - minute + 1440) % 1440;
  const until = new Date(at.getTime() + wait * 60_000);
  until.setUTCSeconds(0, 0);
  return until;
}
