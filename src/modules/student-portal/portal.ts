import type { StorageAdapter } from "@/integrations/storage/types";
import type { Database } from "@/lib/db";
import {
  listActivitiesForGroups,
  type StudentActivity,
} from "@/modules/education/activities-student";
import { guardianCardFileId } from "@/modules/examinations/report-cards";
import { signedFileLink } from "@/modules/files/files";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  listLearningForGroups,
  studentLearningFileLink,
  type StudentLearningItem,
} from "@/modules/learning/student";
import {
  publishedResultsFor,
  type ChildResults,
} from "@/modules/parent-portal/results";
import { classChangesForGroups, type ClassChange } from "./cover";
import { whoAmI } from "./me";
import { timetableForGroups, type TimetablePeriod } from "./timetable";

/**
 * What the student portal shows (Phase 47, ADR-0055). Read-only: nothing here writes except the audit row of a file
 * download. No fees, no attendance of others, no other student's anything: every function starts from `whoAmI`.
 */
export async function myTimetable(
  db: Database,
  context: AccessContext,
): Promise<TimetablePeriod[] | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return timetableForGroups(db, context.tenantId, me.groups);
}

/** Periods a substitute takes in the next 7 days (Phase 50), or null when the sign-in is not linked to a student. */
export async function myClassChanges(
  db: Database,
  context: AccessContext,
): Promise<ClassChange[] | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return classChangesForGroups(db, context.tenantId, me.groups);
}

export async function myLearning(
  db: Database,
  context: AccessContext,
): Promise<StudentLearningItem[] | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return listLearningForGroups(db, context.tenantId, me.groups);
}

/** Published learning activities for the student's own groups, without answers or feedback (Phase 61). */
export async function myActivities(
  db: Database,
  context: AccessContext,
): Promise<StudentActivity[] | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return listActivitiesForGroups(db, context.tenantId, me.groups);
}

export async function myLearningFile(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  itemId: string,
): Promise<string | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return studentLearningFileLink(
    db,
    storage,
    {
      tenantId: context.tenantId,
      studentId: me.studentId,
      userId: context.userId,
      requestId: context.requestId ?? null,
    },
    me.groups,
    itemId,
  );
}

export async function myResults(
  db: Database,
  context: AccessContext,
): Promise<ChildResults | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return publishedResultsFor(db, context.tenantId, me, me.enrollments);
}

/** A five-minute link to one of my report cards (only one offered on my Results page). Audited. */
export async function myReportCardLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  cardId: string,
): Promise<string | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  const fileId = await guardianCardFileId(
    db,
    context.tenantId,
    me.enrollments.map((e) => e.enrollmentId),
    cardId,
  );
  if (!fileId) return null;
  return signedFileLink(db, storage, context, fileId, "report_card.student");
}
