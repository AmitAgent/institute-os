import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { shiftDay } from "@/modules/attendance/sessions";
import { PARENT_ATTENDANCE_DAYS } from "@/modules/parent-portal/attendance";

/**
 * A student's own attendance percent (Phase 98, ADR-0055 point 6), one number per enrollment so school and coaching
 * stay apart. Submitted registers only, over the same days the parent portal shows; present and late count as
 * attended, like the owner's dashboard. No days, no registers and nobody else's numbers.
 */
export const STUDENT_ATTENDANCE_FLAG = "students.own_attendance" as const;

export type OwnAttendance = {
  days: number;
  enrollments: { programName: string; percent: number }[];
};

export async function attendancePercents(
  db: Database,
  tenantId: string,
  enrollments: { enrollmentId: string; programName: string }[],
  today: string,
): Promise<OwnAttendance> {
  const rec = schema.attendanceRecords;
  const ses = schema.attendanceSessions;
  const rows = enrollments.length
    ? await db
        .select({
          enrollmentId: rec.enrollmentId,
          marks: sql<number>`count(*)::int`,
          attended: sql<number>`(count(*) filter (where ${rec.status} in ('present', 'late')))::int`,
        })
        .from(rec)
        .innerJoin(
          ses,
          and(eq(ses.tenantId, rec.tenantId), eq(ses.id, rec.sessionId)),
        )
        .where(
          and(
            eq(rec.tenantId, tenantId),
            inArray(
              rec.enrollmentId,
              enrollments.map((e) => e.enrollmentId),
            ),
            eq(ses.status, "submitted"),
            gte(
              ses.sessionDate,
              shiftDay(today, -(PARENT_ATTENDANCE_DAYS - 1)),
            ),
          ),
        )
        .groupBy(rec.enrollmentId)
    : [];
  return {
    days: PARENT_ATTENDANCE_DAYS,
    enrollments: enrollments.flatMap((e) => {
      const row = rows.find((r) => r.enrollmentId === e.enrollmentId);
      return row
        ? [
            {
              programName: e.programName,
              percent: Math.round((row.attended * 100) / row.marks),
            },
          ]
        : [];
    }),
  };
}
