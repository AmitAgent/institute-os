import type { Database } from "@/lib/db";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  familyAddPickupPerson,
  familyPickups,
  familyRevokePickupPerson,
  GateError,
  type personSchema,
} from "@/modules/operations/gate";
import type { z } from "zod";
import { getMyChild, myGuardianId } from "./children";

/**
 * A guardian's own child's pickup people and history (Phase 77, ADR-0082). Only for a child of a verified, active
 * link; another family's child looks the same as one that does not exist.
 */
export async function myChildPickups(
  db: Database,
  context: AccessContext,
  studentId: string,
) {
  const child = await getMyChild(db, context, studentId);
  if (!child) return null;
  const data = await familyPickups(db, context.tenantId, child.studentId);
  return data ? { child: child.fullName, ...data } : null;
}

async function checked(
  db: Database,
  context: AccessContext,
  studentId: string,
) {
  const child = await getMyChild(db, context, studentId);
  const guardianId = await myGuardianId(db, context);
  if (!child || !guardianId) throw new GateError("Not found.", "not_found");
  return {
    tenantId: context.tenantId,
    userId: context.userId,
    guardianId,
    studentId: child.studentId,
  };
}

export async function addMyPickupPerson(
  db: Database,
  context: AccessContext,
  studentId: string,
  input: z.input<typeof personSchema>,
) {
  return familyAddPickupPerson(
    db,
    await checked(db, context, studentId),
    input,
  );
}

export async function revokeMyPickupPerson(
  db: Database,
  context: AccessContext,
  studentId: string,
  personId: string,
) {
  await familyRevokePickupPerson(
    db,
    await checked(db, context, studentId),
    personId,
  );
}

export { GateError } from "@/modules/operations/gate";
