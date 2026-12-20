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
import { getMyChild } from "./children";

/**
 * A parent helping a young child practise (Phase 62, ADR-0067): young students use the guardian's login and choose the
 * child. Only a child this parent may see, through the enrollments visible to guardians. Attempts record that the
 * guardian was signed in (`guardian_helped`).
 */
async function subjectFor(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{ subject: PracticeSubject; fullName: string } | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child) return null;
  return {
    fullName: child.fullName,
    subject: {
      tenantId: context.tenantId,
      studentId: child.studentId,
      enrollmentIds: child.enrollments
        .filter((e) => e.status === "active")
        .map((e) => e.enrollmentId),
      source: "guardian_helped",
      userId: context.userId,
      requestId: context.requestId ?? null,
    },
  };
}

export async function getMyChildPractice(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<(PracticeList & { fullName: string }) | null> {
  const found = await subjectFor(db, context, studentId);
  return found
    ? { fullName: found.fullName, ...(await listPractice(db, found.subject)) }
    : null;
}

export async function startMyChildPractice(
  db: Database,
  context: AccessContext,
  studentId: string,
  activityId: string,
  idempotencyKey: string,
) {
  const found = await subjectFor(db, context, studentId);
  return found
    ? startAttempt(db, found.subject, activityId, idempotencyKey)
    : null;
}

export async function getMyChildAttempt(
  db: Database,
  context: AccessContext,
  studentId: string,
  attemptId: string,
): Promise<(PracticeAttemptView & { fullName: string }) | null> {
  const found = await subjectFor(db, context, studentId);
  if (!found) return null;
  const view = await getAttemptView(db, found.subject, attemptId);
  return view ? { ...view, fullName: found.fullName } : null;
}

export async function getMyChildHandedIn(
  db: Database,
  context: AccessContext,
  studentId: string,
  activityId: string,
) {
  const found = await subjectFor(db, context, studentId);
  return found ? listSubmittedAttempts(db, found.subject, activityId) : [];
}

export async function saveMyChildAnswer(
  db: Database,
  context: AccessContext,
  studentId: string,
  attemptId: string,
  index: number,
  response: string,
) {
  const found = await subjectFor(db, context, studentId);
  return found
    ? saveAnswer(db, found.subject, attemptId, index, response)
    : null;
}

export async function moveMyChildAttempt(
  db: Database,
  context: AccessContext,
  studentId: string,
  attemptId: string,
  index: number,
) {
  const found = await subjectFor(db, context, studentId);
  if (found) await moveToQuestion(db, found.subject, attemptId, index);
}

export async function askMyChildHint(
  db: Database,
  context: AccessContext,
  studentId: string,
  attemptId: string,
  index: number,
) {
  const found = await subjectFor(db, context, studentId);
  if (found) await showHint(db, found.subject, attemptId, index);
}

export async function submitMyChildAttempt(
  db: Database,
  context: AccessContext,
  studentId: string,
  attemptId: string,
) {
  const found = await subjectFor(db, context, studentId);
  return found ? submitAttempt(db, found.subject, attemptId) : null;
}
