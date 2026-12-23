import type { Database } from "@/lib/db";
import {
  familyLearningHistory,
  familySubmitHomework,
  type History,
  type HistoryFilter,
} from "@/modules/continuity";
import type { AccessContext } from "@/modules/identity-access/policy";
import { whoAmI } from "./me";

/**
 * The signed-in student's own learning history and homework hand-in (Phase 69, ADR-0074). The student comes only from
 * the session (`whoAmI`); the write happens in the continuity module.
 */
export async function myLearningHistory(
  db: Database,
  context: AccessContext,
  filter: HistoryFilter = {},
): Promise<History | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return familyLearningHistory(db, context.tenantId, me.studentId, filter);
}

export async function handInMyHomework(
  db: Database,
  context: AccessContext,
  itemId: string,
  note: string,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (!me) return;
  await familySubmitHomework(
    db,
    {
      tenantId: context.tenantId,
      userId: context.userId,
      requestId: context.requestId ?? null,
      source: "student_submitted",
    },
    { studentId: me.studentId, itemId, note },
  );
}
