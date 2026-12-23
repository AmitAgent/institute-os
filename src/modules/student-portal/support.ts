import type { Database } from "@/lib/db";
import {
  supportForEnrollments,
  type StudentSupportItem,
} from "@/modules/education/support-student";
import type { AccessContext } from "@/modules/identity-access/policy";
import { whoAmI } from "./me";

/**
 * Next steps a teacher chose for the signed-in student (Phase 71, ADR-0076): only accepted or edited suggestions, for
 * their own active enrollments. Never a proposal, the evidence or the reasoning.
 */
export async function mySupport(
  db: Database,
  context: AccessContext,
): Promise<StudentSupportItem[]> {
  const me = await whoAmI(db, context);
  if (!me) return [];
  return supportForEnrollments(
    db,
    context.tenantId,
    me.enrollments
      .filter((e) => e.status === "active")
      .map((e) => e.enrollmentId),
  );
}
