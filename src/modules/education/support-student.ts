import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  SuggestionDirection,
  SupportStepKind,
} from "@/lib/db/schema/support-paths";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

/** The student's side of support suggestions (Phase 71), kept apart from the AI code so portals stay light. */
const sg = schema.supportSuggestions;
const st = schema.supportPathSteps;
const act = schema.learningActivities;
const co = schema.concepts;
const SUPPORT_FLAG = "education.support" as const;

export type StudentSupportItem = {
  conceptTitle: string;
  kind: SupportStepKind;
  activityId: string;
  activityTitle: string;
  direction: SuggestionDirection;
};

/**
 * What a student sees: only suggestions a teacher accepted or edited, for their own enrollments, with the step the
 * teacher chose. Never a proposal, the evidence, the reasoning or the teacher's note.
 */
export async function supportForEnrollments(
  db: Database,
  tenantId: string,
  enrollmentIds: string[],
): Promise<StudentSupportItem[]> {
  if (!enrollmentIds.length) return [];
  if (!(await isFeatureEnabled(db, tenantId, SUPPORT_FLAG))) return [];
  const rows = await db
    .select({
      conceptTitle: co.title,
      stepId: sql<string>`coalesce(${sg.finalStepId}, ${sg.stepId})`,
      direction: sg.direction,
    })
    .from(sg)
    .innerJoin(co, and(eq(co.tenantId, sg.tenantId), eq(co.id, sg.conceptId)))
    .where(
      and(
        eq(sg.tenantId, tenantId),
        inArray(sg.enrollmentId, enrollmentIds),
        inArray(sg.status, ["accepted", "edited"]),
        isNull(sg.outcome),
      ),
    )
    .orderBy(desc(sg.decidedAt))
    .limit(20);
  if (!rows.length) return [];
  const steps = await db
    .select({
      id: st.id,
      kind: st.kind,
      activityId: st.activityId,
      activityTitle: act.title,
    })
    .from(st)
    .innerJoin(
      act,
      and(eq(act.tenantId, st.tenantId), eq(act.id, st.activityId)),
    )
    .where(
      and(
        eq(st.tenantId, tenantId),
        inArray(
          st.id,
          rows.map((r) => r.stepId),
        ),
      ),
    );
  const byId = new Map(steps.map((s) => [s.id, s]));
  return rows.flatMap((r) => {
    const s = byId.get(r.stepId);
    return s
      ? [
          {
            conceptTitle: r.conceptTitle,
            kind: s.kind,
            activityId: s.activityId,
            activityTitle: s.activityTitle,
            direction: r.direction,
          },
        ]
      : [];
  });
}
