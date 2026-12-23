import type { Database } from "@/lib/db";
import type { ReflectionPrompt } from "@/lib/db/schema/student-experience";
import {
  addFamilyInterest,
  deleteFamilyInterest,
  deleteReflection,
  familyInterests,
  interestForDay,
  myReflection,
  writeReflection,
  type FamilyActor,
  type Interest,
  type Reflection,
} from "@/modules/education/experience-family";
import type { AccessContext } from "@/modules/identity-access/policy";
import { whoAmI } from "./me";

/**
 * The signed-in student's interests and reflections (Phase 72, ADR-0077). The student comes only from the session;
 * the writes happen in the education module.
 */
const actor = (context: AccessContext): FamilyActor => ({
  tenantId: context.tenantId,
  userId: context.userId,
  requestId: context.requestId ?? null,
  role: "student",
});

export async function myInterests(
  db: Database,
  context: AccessContext,
): Promise<{ interests: Interest[]; prompt: string | null } | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  const interests = await familyInterests(db, context.tenantId, me.studentId);
  if (!interests) return null;
  return {
    interests,
    prompt: interestForDay(
      interests.map((i) => i.interest),
      new Date().toISOString().slice(0, 10),
    ),
  };
}

export async function addMyInterest(
  db: Database,
  context: AccessContext,
  interest: string,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me) await addFamilyInterest(db, actor(context), me.studentId, interest);
}

export async function deleteMyInterest(
  db: Database,
  context: AccessContext,
  interestId: string,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me)
    await deleteFamilyInterest(db, actor(context), me.studentId, interestId);
}

export async function myAttemptReflection(
  db: Database,
  context: AccessContext,
  attemptId: string,
): Promise<Reflection | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return myReflection(db, context.tenantId, me.studentId, attemptId);
}

export async function writeMyReflection(
  db: Database,
  context: AccessContext,
  attemptId: string,
  answers: Partial<Record<ReflectionPrompt, string>>,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me)
    await writeReflection(db, actor(context), me.studentId, attemptId, answers);
}

export async function deleteMyReflection(
  db: Database,
  context: AccessContext,
  attemptId: string,
): Promise<void> {
  const me = await whoAmI(db, context);
  if (me) await deleteReflection(db, actor(context), me.studentId, attemptId);
}
