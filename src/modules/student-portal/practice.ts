import type { Database } from "@/lib/db";
import {
  getAttemptView,
  listPractice,
  listSubmittedAttempts,
  moveToQuestion,
  saveAnswer,
  showHint,
  startAttempt,
  submitAttempt,
  type PracticeAttemptView,
  type PracticeList,
  type PracticeSubject,
} from "@/modules/education/practice";
import type { AccessContext } from "@/modules/identity-access/policy";
import { whoAmI, type Me } from "./me";

/**
 * A student practising (Phase 62, ADR-0067). Every entry point starts from the signed-in student (`whoAmI`); the
 * writes themselves live in `@/modules/education/practice`, which looks every attempt up inside that student.
 */
function subjectOf(me: Me, context: AccessContext): PracticeSubject {
  return {
    tenantId: context.tenantId,
    studentId: me.studentId,
    enrollmentIds: me.enrollments
      .filter((e) => e.status === "active")
      .map((e) => e.enrollmentId),
    source: "student",
    userId: context.userId,
    requestId: context.requestId ?? null,
  };
}

export async function myPractice(
  db: Database,
  context: AccessContext,
): Promise<PracticeList | null> {
  const me = await whoAmI(db, context);
  return me ? listPractice(db, subjectOf(me, context)) : null;
}

export async function startMyPractice(
  db: Database,
  context: AccessContext,
  activityId: string,
  idempotencyKey: string,
): Promise<{ attemptId: string; resumed: boolean } | null> {
  const me = await whoAmI(db, context);
  return me
    ? startAttempt(db, subjectOf(me, context), activityId, idempotencyKey)
    : null;
}

export async function myAttempt(
  db: Database,
  context: AccessContext,
  attemptId: string,
): Promise<PracticeAttemptView | null> {
  const me = await whoAmI(db, context);
  return me ? getAttemptView(db, subjectOf(me, context), attemptId) : null;
}

export async function myHandedInAttempts(
  db: Database,
  context: AccessContext,
  activityId: string,
) {
  const me = await whoAmI(db, context);
  return me
    ? listSubmittedAttempts(db, subjectOf(me, context), activityId)
    : [];
}

export async function saveMyAnswer(
  db: Database,
  context: AccessContext,
  attemptId: string,
  index: number,
  response: string,
): Promise<PracticeAttemptView | null> {
  const me = await whoAmI(db, context);
  return me
    ? saveAnswer(db, subjectOf(me, context), attemptId, index, response)
    : null;
}

export async function moveMyAttempt(
  db: Database,
  context: AccessContext,
  attemptId: string,
  index: number,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me) await moveToQuestion(db, subjectOf(me, context), attemptId, index);
}

export async function askMyHint(
  db: Database,
  context: AccessContext,
  attemptId: string,
  index: number,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me) await showHint(db, subjectOf(me, context), attemptId, index);
}

export async function submitMyAttempt(
  db: Database,
  context: AccessContext,
  attemptId: string,
): Promise<PracticeAttemptView | null> {
  const me = await whoAmI(db, context);
  return me ? submitAttempt(db, subjectOf(me, context), attemptId) : null;
}
