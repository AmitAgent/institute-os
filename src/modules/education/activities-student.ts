import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { ActivityType } from "@/lib/db/schema/activities";
import {
  activityText,
  studentContent,
  type ActivityContent,
} from "./activity-content";

/**
 * What a student sees of learning activities (Phase 61, ADR-0066): published activities assigned to their own groups,
 * without answers, rubrics, feedback or sources. Kept apart from the teacher services so the student portal does not
 * load AI or teacher code.
 */
const act = schema.learningActivities;
const asg = schema.activityAssignments;

export type StudentActivity = {
  id: string;
  title: string;
  type: ActivityType;
  subjectName: string;
  conceptTitle: string;
  content: ActivityContent;
  text: string;
  publishedAt: Date;
};

/** Published activities assigned to one student's own groups, without answers or feedback (Phase 61). */
export async function listActivitiesForGroups(
  db: Database,
  tenantId: string,
  groups: { sectionIds: string[]; batchIds: string[] },
): Promise<StudentActivity[]> {
  if (!groups.sectionIds.length && !groups.batchIds.length) return [];
  const match = or(
    groups.sectionIds.length
      ? inArray(asg.sectionId, groups.sectionIds)
      : sql`false`,
    groups.batchIds.length ? inArray(asg.batchId, groups.batchIds) : sql`false`,
  )!;
  const rows = await db
    .select({
      id: act.id,
      title: act.title,
      type: act.type,
      content: act.content,
      publishedAt: act.publishedAt,
      conceptTitle: schema.concepts.title,
      subjectName: schema.subjects.name,
    })
    .from(act)
    .innerJoin(
      schema.concepts,
      and(
        eq(schema.concepts.tenantId, act.tenantId),
        eq(schema.concepts.id, act.conceptId),
      ),
    )
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, act.tenantId),
        eq(schema.subjects.id, schema.concepts.subjectId),
      ),
    )
    .where(
      and(
        eq(act.tenantId, tenantId),
        eq(act.status, "published"),
        sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${act.tenantId} and ${asg.activityId} = ${act.id} and ${match})`,
      ),
    )
    .orderBy(desc(act.publishedAt), desc(act.id))
    .limit(100);
  return rows.map((r) => {
    const content = r.content as ActivityContent;
    return {
      id: r.id,
      title: r.title,
      type: r.type,
      subjectName: r.subjectName,
      conceptTitle: r.conceptTitle,
      content: studentContent(content),
      text: activityText(r.type, content, { answers: false }),
      publishedAt: r.publishedAt!,
    };
  });
}
