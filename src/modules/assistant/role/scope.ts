import { and, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { can, type AccessContext } from "@/modules/identity-access/policy";
import { canTeachGroup, listMyTeacherAssignments } from "@/modules/staff";

/**
 * Whose records a member of staff may ask about by name (Phase 91, ADR-0100). Someone with `homework.review` reviews
 * whole branches, and each service limits them to their own. Everyone else: only students now in a section or batch
 * they are assigned to now, the same rule as the learning history (ADR-0074), even where a screen lists the whole branch.
 */
export type TeachingScope = {
  wide: boolean;
  groups: { key: string; label: string }[];
  students: {
    studentId: string;
    enrollmentId: string;
    fullName: string;
    admissionNumber: string | null;
    groupLabel: string;
  }[];
};

/**
 * Every class and batch the person is assigned to, whatever the weekday and whether or not it is on the timetable.
 * "Now" is only the assignment's own dates: one that has ended, or has not started, does not count.
 */
export async function groupsTaught(
  db: Database,
  context: AccessContext,
): Promise<TeachingScope["groups"]> {
  const groups = new Map<string, string>();
  for (const a of await listMyTeacherAssignments(db, context)) {
    const key = a.sectionId ? `section:${a.sectionId}` : `batch:${a.batchId}`;
    if (groups.has(key)) continue;
    const group = a.sectionId
      ? { sectionId: a.sectionId }
      : { batchId: a.batchId! };
    if (await canTeachGroup(db, context, group)) groups.set(key, a.groupLabel);
  }
  return [...groups].map(([key, label]) => ({ key, label }));
}

async function studentsOf(
  db: Database,
  tenantId: string,
  group: { key: string; label: string },
): Promise<TeachingScope["students"]> {
  const [kind, id] = group.key.split(":") as [string, string];
  const place =
    kind === "section"
      ? schema.enrollmentPlacements
      : schema.enrollmentBatchAssignments;
  const inGroup =
    kind === "section"
      ? eq(schema.enrollmentPlacements.sectionId, id)
      : eq(schema.enrollmentBatchAssignments.batchId, id);
  const en = schema.studentEnrollments;
  const st = schema.students;
  const rows = await db
    .select({
      studentId: st.id,
      enrollmentId: en.id,
      fullName: st.fullName,
      admissionNumber: st.admissionNumber,
    })
    .from(place)
    .innerJoin(
      en,
      and(eq(en.tenantId, place.tenantId), eq(en.id, place.enrollmentId)),
    )
    .innerJoin(st, and(eq(st.tenantId, en.tenantId), eq(st.id, en.studentId)))
    .where(
      and(
        eq(place.tenantId, tenantId),
        inGroup,
        isNull(place.endedAt),
        eq(en.status, "active"),
      ),
    )
    .orderBy(st.fullName);
  return rows.map((r) => ({ ...r, groupLabel: group.label }));
}

export async function loadTeachingScope(
  db: Database,
  context: AccessContext,
): Promise<TeachingScope> {
  const groups = await groupsTaught(db, context);
  if (can(context, "homework.review"))
    return { wide: true, groups, students: [] };
  const students = can(context, "students.read")
    ? (
        await Promise.all(
          groups.map((g) => studentsOf(db, context.tenantId, g)),
        )
      ).flat()
    : [];
  return { wide: false, groups, students };
}
