import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { AttendanceStatus } from "@/lib/db/schema";
import { emptyCounts, shiftDay } from "@/modules/attendance/sessions";
import { institutionToday } from "@/modules/staff/assignments";
import type { AccessContext } from "@/modules/identity-access/policy";
import { getMyChild } from "./children";

/**
 * A child's attendance for the parent portal (Phase 21A.2, ADR-0028), through the child access layer: only a child
 * this parent may see, only when the link allows "attendance", only enrollments visible to guardians, and only
 * SUBMITTED sessions (a draft is never shown). A corrected mark shows its current value.
 */
export const PARENT_ATTENDANCE_DAYS = 60;

export type ChildAttendanceDay = {
  date: string;
  sessionLabel: string;
  groupLabel: string;
  status: AttendanceStatus;
};

export type ChildAttendance = {
  from: string;
  to: string;
  enrollments: {
    enrollmentId: string;
    branchName: string;
    programName: string;
    counts: Record<AttendanceStatus, number>;
    /** Newest first. */
    days: ChildAttendanceDay[];
  }[];
};

export async function getMyChildAttendance(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildAttendance | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("attendance")) return null;
  const to = await institutionToday(db, context.tenantId);
  const from = shiftDay(to, -(PARENT_ATTENDANCE_DAYS - 1));
  const rec = schema.attendanceRecords;
  const ses = schema.attendanceSessions;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const ids = child.enrollments.map((e) => e.enrollmentId);
  const rows = ids.length
    ? await db
        .select({
          enrollmentId: rec.enrollmentId,
          status: rec.status,
          date: ses.sessionDate,
          sessionLabel: ses.sessionLabel,
          sectionId: ses.sectionId,
          sectionName: sec.name,
          className: cls.name,
          batchName: bat.name,
          courseName: course.name,
        })
        .from(rec)
        .innerJoin(
          ses,
          and(eq(ses.tenantId, rec.tenantId), eq(ses.id, rec.sessionId)),
        )
        .leftJoin(
          sec,
          and(eq(sec.tenantId, ses.tenantId), eq(sec.id, ses.sectionId)),
        )
        .leftJoin(
          cls,
          and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
        )
        .leftJoin(
          bat,
          and(eq(bat.tenantId, ses.tenantId), eq(bat.id, ses.batchId)),
        )
        .leftJoin(
          course,
          and(eq(course.tenantId, ses.tenantId), eq(course.id, ses.courseId)),
        )
        .where(
          and(
            eq(rec.tenantId, context.tenantId),
            inArray(rec.enrollmentId, ids),
            eq(ses.status, "submitted"),
            gte(ses.sessionDate, from),
          ),
        )
        .orderBy(desc(ses.sessionDate), desc(ses.sessionLabel))
        .limit(2000)
    : [];
  return {
    from,
    to,
    enrollments: child.enrollments.map((enrollment) => {
      const mine = rows.filter(
        (r) => r.enrollmentId === enrollment.enrollmentId,
      );
      const counts = emptyCounts();
      for (const row of mine) counts[row.status as AttendanceStatus] += 1;
      return {
        enrollmentId: enrollment.enrollmentId,
        branchName: enrollment.branchName,
        programName: enrollment.programName,
        counts,
        days: mine.map((row) => ({
          date: row.date,
          sessionLabel: row.sessionLabel,
          groupLabel: row.sectionId
            ? `${row.className ?? ""} ${row.sectionName ?? ""}`.trim()
            : `${row.courseName ?? ""} – ${row.batchName ?? ""}`,
          status: row.status as AttendanceStatus,
        })),
      };
    }),
  };
}
