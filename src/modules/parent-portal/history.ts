import type { Database } from "@/lib/db";
import {
  ContinuityError,
  familyLearningHistory,
  familySubmitHomework,
  type History,
  type HistoryFilter,
} from "@/modules/continuity";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";
import { myGuardianId } from "./children";

/**
 * A guardian's view of one child's learning history, and handing homework in for them (Phase 69, ADR-0074). Only a
 * child linked to this guardian with homework access; the guardian comes only from the session.
 */
async function mayFollow(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<boolean> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return false;
  return (
    await listStudentsGuardianMayAccess(db, {
      tenantId: context.tenantId,
      guardianId,
    })
  ).some(
    (g) => g.studentId === studentId && g.permittedAccess.includes("homework"),
  );
}

export async function myChildLearningHistory(
  db: Database,
  context: AccessContext,
  studentId: string,
  filter: HistoryFilter = {},
): Promise<History | null> {
  if (!(await mayFollow(db, context, studentId))) return null;
  return familyLearningHistory(db, context.tenantId, studentId, filter);
}

export async function handInChildHomework(
  db: Database,
  context: AccessContext,
  studentId: string,
  itemId: string,
  note: string,
): Promise<void> {
  if (!(await mayFollow(db, context, studentId)))
    throw new ContinuityError("Not found.", "not_found");
  await familySubmitHomework(
    db,
    {
      tenantId: context.tenantId,
      userId: context.userId,
      requestId: context.requestId ?? null,
      source: "guardian_submitted",
    },
    { studentId, itemId, note },
  );
}
