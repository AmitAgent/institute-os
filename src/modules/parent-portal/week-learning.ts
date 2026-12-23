import type { Database } from "@/lib/db";
import type { LearningNoteItem } from "@/lib/db/schema/interventions";
import {
  LEARNING_NOTE_FLAG,
  learningBetween,
  weekStartOf,
} from "@/modules/education/learning-notes";
import type { AccessContext } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff";
import { getMyChild } from "./children";

/**
 * The read-only "this week's learning" card (Phase 64, ADR-0069): what was taught to this child since Monday and the
 * teachers' "how to help at home" tips. Only for a child of this guardian (verified, active link) with the homework
 * area shared, and only while the owner's switch is on. No marks, ranks or evidence about the child.
 */
export type WeekLearning = {
  weekStart: string;
  items: Omit<LearningNoteItem, "child">[];
};

export async function getMyChildWeekLearning(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<WeekLearning | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("homework")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, LEARNING_NOTE_FLAG)))
    return null;
  const today = await institutionToday(db, context.tenantId);
  const weekStart = weekStartOf(today);
  const found = await learningBetween(db, context.tenantId, weekStart, today, [
    child.studentId,
  ]);
  return {
    weekStart,
    items: (found.get(child.studentId) ?? []).map((i) => ({
      subject: i.subject,
      concept: i.concept,
      tipEn: i.tipEn,
      tipHi: i.tipHi,
    })),
  };
}
