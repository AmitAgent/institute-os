import { and, eq, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "./assignments";
import { idSchema, isoDate } from "./validators";

/**
 * A teaching group: a school section or a coaching batch. `subjectId` narrows the question to one subject.
 *
 * - Without a subject: does the person teach this group at all (class teacher, or any subject)? Attendance asks this.
 * - With a subject: are they the subject teacher for that subject in this group? Marks and progress ask this. Being
 *   class teacher does NOT answer yes to a subject question.
 */
export type TeachingGroup =
  | { sectionId: string; subjectId?: string }
  | { batchId: string; subjectId?: string };

/**
 * Teacher scope (Phase 14B.1, ADR-0016). True only when ALL of these hold on `on` (default: today in the institute's
 * time zone):
 *
 * 1. the person's membership is linked to a staff record that is not archived and not marked as left;
 * 2. that record has a teacher assignment for the group (and subject, when asked) whose dates cover the day;
 * 3. it also has a staff assignment for the group's branch-program pair whose dates cover the day;
 * 4. the group (section or batch, and its class or course) is not archived;
 * 5. the person's own branch scope includes the group's branch.
 *
 * Anything else, including malformed ids or another institute's group, is false. It never throws for a "no", so
 * callers can combine it with a permission check: `can(context, "attendance.manage") && await canTeachGroup(...)`.
 */
export async function canTeachGroup(
  db: Database,
  context: AccessContext,
  group: TeachingGroup,
  on?: string,
): Promise<boolean> {
  const groupId = idSchema.safeParse(
    "sectionId" in group ? group.sectionId : group.batchId,
  );
  if (!groupId.success) return false;
  let subjectId: string | null = null;
  if (group.subjectId !== undefined) {
    const parsed = idSchema.safeParse(group.subjectId);
    if (!parsed.success) return false;
    subjectId = parsed.data;
  }
  let day: string;
  if (on === undefined) {
    day = await institutionToday(db, context.tenantId);
  } else {
    const parsed = isoDate.safeParse(on);
    if (!parsed.success) return false;
    day = parsed.data;
  }

  const ta = schema.teacherAssignments;
  const sa = schema.staffAssignments;
  const st = schema.staff;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const covers = (start: typeof ta.startsOn, end: typeof ta.endsOn) =>
    and(lte(start, day), or(isNull(end), gte(end, day)));

  const groupStillOpen =
    "sectionId" in group
      ? sql`exists (select 1 from ${sec} join ${cls} on ${cls.tenantId} = ${sec.tenantId} and ${cls.id} = ${sec.classId}
          where ${sec.tenantId} = ${ta.tenantId} and ${sec.id} = ${ta.sectionId}
          and ${sec.archivedAt} is null and ${cls.archivedAt} is null)`
      : sql`exists (select 1 from ${bat} join ${course} on ${course.tenantId} = ${bat.tenantId} and ${course.id} = ${bat.courseId}
          where ${bat.tenantId} = ${ta.tenantId} and ${bat.id} = ${ta.batchId}
          and ${bat.archivedAt} is null and ${course.archivedAt} is null)`;

  const rows = await db
    .select({ branchId: ta.branchId })
    .from(ta)
    .innerJoin(st, and(eq(st.tenantId, ta.tenantId), eq(st.id, ta.staffId)))
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(st.membershipId, context.membershipId),
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        "sectionId" in group
          ? eq(ta.sectionId, groupId.data)
          : eq(ta.batchId, groupId.data),
        subjectId === null
          ? undefined
          : and(eq(ta.kind, "subject_teacher"), eq(ta.subjectId, subjectId)),
        covers(ta.startsOn, ta.endsOn),
        // A substitute counts only while the leave it covers stays approved (Phase 44).
        sql`(${ta.kind} <> 'substitute' or exists (select 1 from leave_requests l
          where l.tenant_id = ${ta.tenantId} and l.id = ${ta.leaveRequestId} and l.status = 'approved'))`,
        sql`exists (select 1 from ${sa} where ${sa.tenantId} = ${ta.tenantId} and ${sa.staffId} = ${ta.staffId}
          and ${sa.branchProgramId} = ${ta.branchProgramId}
          and ${sa.startsOn} <= ${day} and (${sa.endsOn} is null or ${sa.endsOn} >= ${day}))`,
        groupStillOpen,
      ),
    )
    .limit(5);
  return rows.some((row) => canAccessBranch(context, row.branchId));
}
