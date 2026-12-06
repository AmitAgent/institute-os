import { DEFAULT_ACADEMIC_YEAR_START_MONTH } from "./constants";

/**
 * Pure helpers for academic years (no database, no Next.js). Dates are plain "YYYY-MM-DD" strings so no time zone
 * can shift them by a day; the only clock-dependent helper takes the time zone explicitly.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD ("2027-02-30" is not). */
export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function toUtcDay(value: string): number {
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return Date.UTC(year, month - 1, day);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). Negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcDay(to) - toUtcDay(from)) / 86_400_000);
}

export type SuggestedAcademicYear = {
  name: string;
  startsOn: string;
  endsOn: string;
};

/**
 * A pre-filled year starting on the first day of `startMonth` in `startYear` and ending the day before the same date a
 * year later. April 2026 gives "2026-27", 1 April 2026 to 31 March 2027; a January start gives the calendar year "2026".
 */
export function suggestAcademicYear(
  startYear: number,
  startMonth: number = DEFAULT_ACADEMIC_YEAR_START_MONTH,
): SuggestedAcademicYear {
  if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 2200) {
    throw new RangeError("Choose a year between 2000 and 2200.");
  }
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new RangeError("Choose a month from 1 to 12.");
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  // Day 0 of the start month, one year on, is the last day of the month before it.
  const end = new Date(Date.UTC(startYear + 1, startMonth - 1, 0));
  return {
    name:
      startMonth === 1
        ? String(startYear)
        : `${startYear}-${pad((startYear + 1) % 100)}`,
    startsOn: `${startYear}-${pad(startMonth)}-01`,
    endsOn: `${end.getUTCFullYear()}-${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())}`,
  };
}

/** Today's date (YYYY-MM-DD) in the institute's time zone. An unknown zone falls back to UTC rather than failing. */
export function todayInTimezone(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
