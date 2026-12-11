import { messages } from "@/lib/messages";
import type { AttendanceStatus } from "@/lib/db/schema/attendance";

const m = messages.attendance;

/** A stored YYYY-MM-DD date as "Fri, 11 Dec 2026". */
export function formatAttendanceDate(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

/** "Present 3 · Absent 1 · Late 0 · Leave 0". */
export function formatCounts(counts: Record<AttendanceStatus, number>): string {
  return m.counts
    .replace("{present}", String(counts.present))
    .replace("{absent}", String(counts.absent))
    .replace("{late}", String(counts.late))
    .replace("{leave}", String(counts.leave));
}

export const attendanceStatusOptions = (
  ["present", "absent", "late", "leave"] as const
).map((value) => ({ value, label: m.statuses[value] }));
