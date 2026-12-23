import type { Database } from "@/lib/db";
import { familyGrowth, type SnapshotView } from "@/modules/growth-profile";
import type { AccessContext } from "@/modules/identity-access/policy";
import { whoAmI } from "./me";

/** The signed-in student's own confirmed growth profiles (Phase 70, ADR-0075). Read-only. */
export async function myGrowth(
  db: Database,
  context: AccessContext,
): Promise<SnapshotView[] | null> {
  const me = await whoAmI(db, context);
  if (!me) return null;
  return familyGrowth(db, context.tenantId, me.studentId);
}
