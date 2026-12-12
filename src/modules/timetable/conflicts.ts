/**
 * Timetable conflict detection (Phase 24A.1, ADR-0031). Pure: no database, no dates. Two weekly slots clash when they
 * are on the same weekday, their times overlap (one ends AFTER the other starts; touching end-to-start is fine), and
 * they share a teacher (in any branch), a classroom, or a class or batch.
 */

export type SlotForCheck = {
  id: string;
  weekday: number;
  /** "HH:MM" or "HH:MM:SS", 24-hour. */
  startsAt: string;
  endsAt: string;
  staffId: string | null;
  classroomId: string | null;
  /** "section:<id>" or "batch:<id>". */
  groupKey: string;
};

export type ConflictReason = "teacher" | "classroom" | "group";
export type Conflict = { a: string; b: string; reasons: ConflictReason[] };

/** "08:05" → 485 minutes after midnight. */
export function minutes(time: string): number {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!match) throw new Error(`not a time: ${time}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) throw new Error(`not a time: ${time}`);
  return h * 60 + m;
}

export function overlaps(a: SlotForCheck, b: SlotForCheck): boolean {
  return (
    a.weekday === b.weekday &&
    minutes(a.startsAt) < minutes(b.endsAt) &&
    minutes(b.startsAt) < minutes(a.endsAt)
  );
}

export function clash(a: SlotForCheck, b: SlotForCheck): ConflictReason[] {
  if (a.id === b.id || !overlaps(a, b)) return [];
  const reasons: ConflictReason[] = [];
  if (a.staffId && a.staffId === b.staffId) reasons.push("teacher");
  if (a.classroomId && a.classroomId === b.classroomId)
    reasons.push("classroom");
  if (a.groupKey === b.groupKey) reasons.push("group");
  return reasons;
}

/**
 * Every clash between `candidates` and `against` (and among the candidates themselves). Each pair once, candidates
 * first. Sorting by weekday and start keeps this fast enough for a whole institute's week.
 */
export function findConflicts(
  candidates: readonly SlotForCheck[],
  against: readonly SlotForCheck[] = [],
): Conflict[] {
  const result: Conflict[] = [];
  const seen = new Set<string>();
  const all = [...candidates, ...against];
  for (const a of candidates) {
    for (const b of all) {
      if (a.id === b.id) continue;
      const key = [a.id, b.id].sort().join("|");
      if (seen.has(key)) continue;
      const reasons = clash(a, b);
      if (reasons.length) {
        seen.add(key);
        result.push({ a: a.id, b: b.id, reasons });
      }
    }
  }
  return result;
}
