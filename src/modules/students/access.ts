import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  AccessStatus,
  GuardianAccessArea,
  GuardianRelationship,
  VerificationStatus,
} from "@/lib/db/schema/students";

/**
 * THE rule for what a student-guardian link grants (README §14.2, ADR-0009). A link grants parent access only
 * when it is verified by staff AND has not been revoked. An unverified link, a revoked link, a shared phone
 * number or a matching name grants nothing.
 *
 * Phase 19 (the parent portal) must decide what a parent can see by calling these functions, never by looking
 * at a phone number. Both identifiers must come from the server's own session handling: `tenantId` from the
 * request host and `guardianId` from the signed-in guardian's own account, never from a request body.
 */
export function linkGrantsAccess(link: {
  verificationStatus: VerificationStatus | string;
  accessStatus: AccessStatus | string;
}): boolean {
  return (
    link.verificationStatus === "verified" && link.accessStatus === "active"
  );
}

export type AccessibleStudent = {
  studentId: string;
  relationshipType: GuardianRelationship;
  permittedAccess: GuardianAccessArea[];
};

/** Every student this guardian may act for right now. Unverified and revoked links are not returned. */
export async function listStudentsGuardianMayAccess(
  db: Database,
  scope: { tenantId: string; guardianId: string },
): Promise<AccessibleStudent[]> {
  const links = schema.studentGuardians;
  const rows = await db
    .select({
      studentId: links.studentId,
      relationshipType: links.relationshipType,
      permittedAccess: links.permittedAccess,
    })
    .from(links)
    .where(
      and(
        eq(links.tenantId, scope.tenantId),
        eq(links.guardianId, scope.guardianId),
        eq(links.verificationStatus, "verified"),
        eq(links.accessStatus, "active"),
      ),
    );
  return rows.map((row) => ({
    studentId: row.studentId,
    relationshipType: row.relationshipType as GuardianRelationship,
    permittedAccess: row.permittedAccess as GuardianAccessArea[],
  }));
}

/** May this guardian see this area (for example "fees") of this student? False unless a verified, active link allows it. */
export async function guardianMayAccess(
  db: Database,
  scope: { tenantId: string; guardianId: string; studentId: string },
  area: GuardianAccessArea,
): Promise<boolean> {
  const students = await listStudentsGuardianMayAccess(db, scope);
  return students.some(
    (student) =>
      student.studentId === scope.studentId &&
      student.permittedAccess.includes(area),
  );
}
