import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { StudentGroups } from "@/modules/learning/student";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Who a signed-in student is (Phase 47, ADR-0055): the student row pointing at this membership, or null. Never from
 * anything the browser sends. Everything in the student portal starts here, so a student only ever reads their own
 * enrollments, groups, homework and results, and never fees.
 */
export type Me = {
  studentId: string;
  fullName: string;
  enrollments: {
    enrollmentId: string;
    branchName: string;
    programName: string;
    status: string;
  }[];
  /** Current sections (open placements) and open batch assignments of ACTIVE enrollments. */
  groups: StudentGroups;
};

export async function whoAmI(
  db: Database,
  context: AccessContext,
): Promise<Me | null> {
  assertCan(context, "portal.student.access");
  const st = schema.students;
  const [me] = await db
    .select({ id: st.id, fullName: st.fullName })
    .from(st)
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        eq(st.membershipId, context.membershipId),
      ),
    );
  if (!me) return null;
  return studentView(db, context.tenantId, me.id, me.fullName);
}

/** The student's enrollments and current groups. The caller has already decided this student may be seen. */
export async function studentView(
  db: Database,
  tenantId: string,
  studentId: string,
  fullName: string,
): Promise<Me> {
  const en = schema.studentEnrollments;
  const bp = schema.branchPrograms;
  const enrollments = await db
    .select({
      enrollmentId: en.id,
      status: en.status,
      branchName: schema.branches.name,
      programName: schema.programs.name,
    })
    .from(en)
    .innerJoin(
      bp,
      and(eq(bp.tenantId, en.tenantId), eq(bp.id, en.branchProgramId)),
    )
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, bp.tenantId),
        eq(schema.branches.id, bp.branchId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, bp.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    )
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.studentId, studentId),
        inArray(en.status, ["active", "completed"]),
      ),
    )
    .orderBy(asc(en.createdAt));
  const active = enrollments
    .filter((e) => e.status === "active")
    .map((e) => e.enrollmentId);
  return {
    studentId,
    fullName,
    enrollments,
    groups: await groupsOfEnrollments(db, tenantId, active),
  };
}

/** Current sections (open placements) and open batch assignments of the given enrollments. */
export async function groupsOfEnrollments(
  db: Database,
  tenantId: string,
  enrollmentIds: string[],
): Promise<StudentGroups> {
  if (enrollmentIds.length === 0) return { sectionIds: [], batchIds: [] };
  const pl = schema.enrollmentPlacements;
  const eba = schema.enrollmentBatchAssignments;
  const [sections, batches] = await Promise.all([
    db
      .select({ id: pl.sectionId })
      .from(pl)
      .where(
        and(
          eq(pl.tenantId, tenantId),
          inArray(pl.enrollmentId, enrollmentIds),
          isNull(pl.endedAt),
        ),
      ),
    db
      .select({ id: eba.batchId })
      .from(eba)
      .where(
        and(
          eq(eba.tenantId, tenantId),
          inArray(eba.enrollmentId, enrollmentIds),
          isNull(eba.endedAt),
        ),
      ),
  ]);
  return {
    sectionIds: [
      ...new Set(sections.map((s) => s.id).filter((x): x is string => !!x)),
    ],
    batchIds: [...new Set(batches.map((b) => b.id))],
  };
}
