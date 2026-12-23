import type { Database } from "@/lib/db";
import {
  addFamilyInterest,
  deleteFamilyInterest,
  ExperienceError,
  familyInterests,
  type FamilyActor,
  type Interest,
} from "@/modules/education/experience-family";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";
import { myGuardianId } from "./children";

/**
 * A guardian adds or deletes a linked child's interests (Phase 72, ADR-0077). Any verified link is enough: interests
 * are optional and only vary example prompts. The guardian comes only from the session.
 */
async function linked(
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
  ).some((g) => g.studentId === studentId);
}

const actor = (context: AccessContext): FamilyActor => ({
  tenantId: context.tenantId,
  userId: context.userId,
  requestId: context.requestId ?? null,
  role: "guardian",
});

export async function childInterests(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<Interest[] | null> {
  if (!(await linked(db, context, studentId))) return null;
  return familyInterests(db, context.tenantId, studentId);
}

export async function addChildInterest(
  db: Database,
  context: AccessContext,
  studentId: string,
  interest: string,
): Promise<void> {
  if (!(await linked(db, context, studentId)))
    throw new ExperienceError("Not found.", "not_found");
  await addFamilyInterest(db, actor(context), studentId, interest);
}

export async function deleteChildInterest(
  db: Database,
  context: AccessContext,
  studentId: string,
  interestId: string,
): Promise<void> {
  if (!(await linked(db, context, studentId)))
    throw new ExperienceError("Not found.", "not_found");
  await deleteFamilyInterest(db, actor(context), studentId, interestId);
}
