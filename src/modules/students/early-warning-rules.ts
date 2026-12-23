import type { EarlyWarningEvidence } from "@/lib/db/schema/early-warning";

/**
 * Pure rules for early-warning indicators (Phase 74, ADR-0079). Each returns the evidence when the rule is met, or
 * null. "Leave" is excused: it is neither present nor absent. A student is compared only with their own earlier exams.
 */
export type Thresholds = {
  attendanceDays: number;
  attendanceBelowPercent: number;
  minSessions: number;
  consecutiveAbsences: number;
  marksDropPercent: number;
};

/** Cautious defaults; the owner may change them. */
export const DEFAULT_THRESHOLDS: Thresholds = {
  attendanceDays: 30,
  attendanceBelowPercent: 75,
  minSessions: 8,
  consecutiveAbsences: 3,
  marksDropPercent: 15,
};

export type AttendanceMark = {
  on: string;
  status: "present" | "absent" | "late" | "leave";
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function attendanceLow(
  marks: AttendanceMark[],
  window: { from: string; to: string },
  t: Thresholds,
): EarlyWarningEvidence | null {
  const inWindow = marks.filter(
    (m) => m.on >= window.from && m.on <= window.to,
  );
  const count = (s: AttendanceMark["status"]) =>
    inWindow.filter((m) => m.status === s).length;
  const present = count("present");
  const late = count("late");
  const absent = count("absent");
  const leave = count("leave");
  const counted = present + late + absent;
  if (counted < t.minSessions) return null;
  const percent = round1((100 * (present + late)) / counted);
  if (percent >= t.attendanceBelowPercent) return null;
  return {
    kind: "attendance_low",
    from: window.from,
    to: window.to,
    present,
    late,
    absent,
    leave,
    percent,
    threshold: t.attendanceBelowPercent,
    lastAbsentOn: inWindow
      .filter((m) => m.status === "absent")
      .reduce((a, m) => (m.on > a ? m.on : a), ""),
  };
}

/** The most recent registers (leave skipped) are all absences, at least `consecutiveAbsences` of them. */
export function consecutiveAbsences(
  marks: AttendanceMark[],
  t: Thresholds,
): EarlyWarningEvidence | null {
  const recent = marks
    .filter((m) => m.status !== "leave")
    .sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
  const run: string[] = [];
  for (const m of recent) {
    if (m.status !== "absent") break;
    run.push(m.on);
  }
  if (run.length < t.consecutiveAbsences) return null;
  return {
    kind: "consecutive_absences",
    dates: run.slice(0, 30).reverse(),
    threshold: t.consecutiveAbsences,
  };
}

export type ExamResult = { exam: string; on: string; percent: number };

/** The latest exam is `marksDropPercent` or more below the mean of the student's own previous one or two exams. */
export function marksDrop(
  exams: ExamResult[],
  t: Thresholds,
): EarlyWarningEvidence | null {
  const sorted = [...exams].sort((a, b) =>
    a.on < b.on ? 1 : a.on > b.on ? -1 : 0,
  );
  const [latest, ...rest] = sorted;
  const earlier = rest.slice(0, 2);
  if (!latest || earlier.length === 0) return null;
  const mean = earlier.reduce((a, e) => a + e.percent, 0) / earlier.length;
  const drop = round1(mean - latest.percent);
  if (drop < t.marksDropPercent) return null;
  return {
    kind: "marks_drop",
    latest,
    earlier,
    drop,
    threshold: t.marksDropPercent,
  };
}

/** Evidence newer than the last review, so a reviewed flag is raised again only when something new happened. */
export function newerThan(
  evidence: EarlyWarningEvidence,
  reviewedOn: string | null,
): boolean {
  if (!reviewedOn) return true;
  if (evidence.kind === "attendance_low")
    return evidence.lastAbsentOn > reviewedOn;
  if (evidence.kind === "consecutive_absences")
    return evidence.dates.some((d) => d > reviewedOn);
  return evidence.latest.on > reviewedOn;
}
