import { and, eq, isNull, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { DbTransaction } from "@/modules/audit";
import {
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { EnrollmentNotFoundError } from "@/modules/students/errors";
import { lockSchoolClass } from "./classes";
import {
  EnrollmentNotActiveError,
  ParentArchivedError,
  PlacementMismatchError,
} from "./errors";
import { lockAcademicYearShared, lockSchoolSection } from "./sections";
import { lockUsablePair } from "./shared";

/**
 * The placement rules of ADR-0012, shared by placing one student (`placements.ts`) and promoting a section
 * (`promotion.ts`), so the two can never disagree. Internal to this module: callers check permissions first.
 */
const p = schema.enrollmentPlacements;
const e = schema.studentEnrollments;

/** Locks a section that is about to receive students, in the module's order: section, class, pair, year. */
export async function lockPlacementTarget(
  tx: DbTransaction,
  context: AccessContext,
  sectionId: string,
) {
  const section = await lockSchoolSection(tx, context, sectionId, "share");
  if (section.archivedAt) throw new ParentArchivedError("section");
  const klass = await lockSchoolClass(tx, context, section.classId, "share");
  if (klass.archivedAt) throw new ParentArchivedError("class");
  const pair = await lockUsablePair(tx, context, section.branchProgramId, {
    requireSchoolModel: true,
  });
  const year = await lockAcademicYearShared(
    tx,
    context.tenantId,
    section.academicYearId,
  );
  if (year.archivedAt) throw new ParentArchivedError("academic year");
  return { section, klass, pair, year };
}

export type PlacementTarget = Awaited<ReturnType<typeof lockPlacementTarget>>;

/** Locks one enrollment of this institute and the person's branches, or answers "not found". */
export async function lockEnrollment(
  tx: DbTransaction,
  context: AccessContext,
  enrollmentId: string,
) {
  const [enrollment] = await tx
    .select({
      id: e.id,
      branchId: e.branchId,
      branchProgramId: e.branchProgramId,
      status: e.status,
    })
    .from(e)
    .where(and(eq(e.tenantId, context.tenantId), eq(e.id, enrollmentId)))
    .for("update");
  if (!enrollment || !canAccessBranch(context, enrollment.branchId)) {
    throw new EnrollmentNotFoundError();
  }
  return enrollment;
}

/** Only an active enrollment of the section's own branch and program may be placed in it. */
export function assertPlaceable(
  enrollment: { status: string; branchProgramId: string },
  target: PlacementTarget,
) {
  if (enrollment.status !== "active") throw new EnrollmentNotActiveError();
  if (enrollment.branchProgramId !== target.pair.id) {
    throw new PlacementMismatchError();
  }
}

/** The placement in force for one year, locked; undefined when there is none. */
export async function lockCurrentPlacement(
  tx: DbTransaction,
  context: AccessContext,
  enrollmentId: string,
  academicYearId: string,
) {
  const [current] = await tx
    .select({ id: p.id, sectionId: p.sectionId })
    .from(p)
    .where(
      and(
        eq(p.tenantId, context.tenantId),
        eq(p.enrollmentId, enrollmentId),
        eq(p.academicYearId, academicYearId),
        isNull(p.endedAt),
      ),
    )
    .for("update");
  return current;
}

/** Ends a placement. The row stays as history; a trigger allows no other change to it. */
export async function endPlacement(
  tx: DbTransaction,
  context: AccessContext,
  placementId: string,
  reason: string | null,
) {
  await tx
    .update(p)
    .set({
      // `now()` is the database's clock, so an ended row can never look older than its start.
      endedAt: sql`now()`,
      endedByUserId: context.userId,
      endedReason: reason,
    })
    .where(and(eq(p.tenantId, context.tenantId), eq(p.id, placementId)));
}

export async function insertPlacement(
  tx: DbTransaction,
  context: AccessContext,
  target: PlacementTarget,
  enrollmentId: string,
  reason: string | null,
): Promise<{ id: string }> {
  const [created] = await tx
    .insert(p)
    .values({
      tenantId: context.tenantId,
      enrollmentId,
      branchProgramId: target.pair.id,
      branchId: target.pair.branchId,
      academicYearId: target.year.id,
      classId: target.klass.id,
      sectionId: target.section.id,
      placedByUserId: context.userId,
      reason,
    })
    .returning({ id: p.id });
  return created!;
}
