import type { Database } from "@/lib/db";
import { familyGrowth, type SnapshotView } from "@/modules/growth-profile";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";
import { myGuardianId } from "./children";

/**
 * A guardian's view of one child's confirmed growth profiles (Phase 70, ADR-0075): only a linked child whose link
 * allows results. Drafts are never shown.
 */
export async function myChildGrowth(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<SnapshotView[] | null> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return null;
  const allowed = (
    await listStudentsGuardianMayAccess(db, {
      tenantId: context.tenantId,
      guardianId,
    })
  ).some(
    (g) => g.studentId === studentId && g.permittedAccess.includes("results"),
  );
  if (!allowed) return null;
  return familyGrowth(db, context.tenantId, studentId);
}
