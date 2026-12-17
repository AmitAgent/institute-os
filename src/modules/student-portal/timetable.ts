import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { todayInTimezone } from "@/modules/academics-school/format";
import { schema, type Database } from "@/lib/db";
import type { StudentGroups } from "@/modules/learning/student";

/**
 * A student's weekly timetable (Phase 47): PUBLISHED periods of their current sections and batches, with subject,
 * teacher and room. Drafts and retired periods are never read. Used by the student portal and, for young students,
 * by the parent portal for a chosen child.
 */
export type TimetablePeriod = {
  weekday: number;
  startsAt: string;
  endsAt: string;
  groupName: string;
  subjectName: string | null;
  teacherName: string | null;
  roomName: string | null;
};

export async function timetableForGroups(
  db: Database,
  tenantId: string,
  groups: StudentGroups,
): Promise<TimetablePeriod[]> {
  if (groups.sectionIds.length === 0 && groups.batchIds.length === 0) return [];
  const s = schema.timetableSlots;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const rows = await db
    .select({
      weekday: s.weekday,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      sectionName: sec.name,
      className: cls.name,
      batchName: bat.name,
      subjectName: schema.subjects.name,
      teacherName: schema.staff.fullName,
      roomName: schema.classrooms.name,
    })
    .from(s)
    .leftJoin(sec, and(eq(sec.tenantId, s.tenantId), eq(sec.id, s.sectionId)))
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(bat, and(eq(bat.tenantId, s.tenantId), eq(bat.id, s.batchId)))
    .leftJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, s.tenantId),
        eq(schema.subjects.id, s.subjectId),
      ),
    )
    .leftJoin(
      schema.staff,
      and(
        eq(schema.staff.tenantId, s.tenantId),
        eq(schema.staff.id, s.staffId),
      ),
    )
    .leftJoin(
      schema.classrooms,
      and(
        eq(schema.classrooms.tenantId, s.tenantId),
        eq(schema.classrooms.id, s.classroomId),
      ),
    )
    .where(
      and(
        eq(s.tenantId, tenantId),
        eq(s.status, "published"),
        or(
          groups.sectionIds.length
            ? inArray(s.sectionId, groups.sectionIds)
            : sql`false`,
          groups.batchIds.length
            ? inArray(s.batchId, groups.batchIds)
            : sql`false`,
        ),
      ),
    )
    .orderBy(asc(s.weekday), asc(s.startsAt));
  return rows.map((r) => ({
    weekday: r.weekday,
    startsAt: r.startsAt.slice(0, 5),
    endsAt: r.endsAt.slice(0, 5),
    groupName: r.sectionName
      ? `${r.className ?? ""} ${r.sectionName}`.trim()
      : (r.batchName ?? ""),
    subjectName: r.subjectName,
    teacherName: r.teacherName,
    roomName: r.roomName,
  }));
}

/** Today's ISO weekday (1 = Monday … 7 = Sunday) in the institute's time zone. */
export function weekdayIn(timeZone: string, now: Date = new Date()): number {
  const day = todayInTimezone(now, timeZone);
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}
