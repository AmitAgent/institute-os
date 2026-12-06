import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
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
import { auditBase, branchVisibility, lockUsablePair } from "./shared";
import {
  idSchema,
  placeEnrollmentSchema,
  removePlacementSchema,
  type PlaceEnrollmentInput,
  type RemovePlacementInput,
} from "./validators";

/**
 * Placing a school enrollment in an academic year, class and section (Phase 12B, ADR-0012, README §8.1, §7.2).
 *
 * A placement belongs to an ENROLLMENT, not to a student: a child with a school and a coaching enrollment has two
 * independent records, and only the school one can sit in a class. Moving a student ends the current row and adds a
 * new one, so the same table is the history. There is at most one current placement per enrollment per year.
 *
 * The caller names a SECTION. The class, year, branch and program all come from that section, never from the input,
 * and the database proves they agree with the enrollment (composite keys). Writing needs `enrollments.manage` and
 * `academics.read`, plus access to the enrollment's branch. A section, class or enrollment of another institute, or
 * outside the person's branches, gives the same "not found" as one that does not exist.
 *
 * Archived classes, sections and years are refused for new placements. Archiving one never moves a student.
 * Withdrawn and completed enrollments cannot be placed. Nothing is deleted.
 */
export type PlacementView = {
  id: string;
  enrollmentId: string;
  academicYearId: string;
  academicYearName: string;
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  placedAt: Date;
  reason: string | null;
  endedAt: Date | null;
  endedReason: string | null;
  /** True while this is the placement in force for its year. */
  current: boolean;
};

export type PlaceableSection = {
  id: string;
  name: string;
  classId: string;
  className: string;
  academicYearId: string;
  academicYearName: string;
};

export type SectionRosterEntry = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  placedAt: Date;
};

const p = schema.enrollmentPlacements;
const e = schema.studentEnrollments;
const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const yr = schema.academicYears;

/** The most students a roster shows. A section is a classroom, so this is far above any real size. */
const ROSTER_LIMIT = 500;

async function visibleEnrollment(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
) {
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new EnrollmentNotFoundError();
  const [row] = await db
    .select({
      id: e.id,
      branchId: e.branchId,
      branchProgramId: e.branchProgramId,
      status: e.status,
    })
    .from(e)
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        eq(e.id, id.data),
        branchVisibility(context, e.branchId),
      ),
    );
  if (!row) throw new EnrollmentNotFoundError();
  return row;
}

/**
 * Every placement an enrollment has had, newest first: the ones in force and the ones that ended. Needs
 * `students.read` and the enrollment's branch.
 */
export async function listPlacementsForEnrollment(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<PlacementView[]> {
  assertCan(context, "students.read");
  const enrollment = await visibleEnrollment(db, context, enrollmentId);
  const rows = await db
    .select({
      id: p.id,
      enrollmentId: p.enrollmentId,
      academicYearId: p.academicYearId,
      academicYearName: yr.name,
      classId: p.classId,
      className: cls.name,
      sectionId: p.sectionId,
      sectionName: sec.name,
      placedAt: p.placedAt,
      reason: p.reason,
      endedAt: p.endedAt,
      endedReason: p.endedReason,
    })
    .from(p)
    .innerJoin(sec, and(eq(sec.tenantId, p.tenantId), eq(sec.id, p.sectionId)))
    .innerJoin(cls, and(eq(cls.tenantId, p.tenantId), eq(cls.id, p.classId)))
    .innerJoin(
      yr,
      and(eq(yr.tenantId, p.tenantId), eq(yr.id, p.academicYearId)),
    )
    .where(
      and(eq(p.tenantId, context.tenantId), eq(p.enrollmentId, enrollment.id)),
    )
    .orderBy(desc(p.placedAt), desc(p.id));
  return rows.map((row) => ({ ...row, current: row.endedAt === null }));
}

/**
 * The sections this enrollment may be placed in: same branch and program, and neither the section, its class, its
 * year nor the pair is archived. Newest year first. Needs `enrollments.manage` and `academics.read`.
 */
export async function listPlaceableSections(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<PlaceableSection[]> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  const enrollment = await visibleEnrollment(db, context, enrollmentId);
  const bp = schema.branchPrograms;
  return db
    .select({
      id: sec.id,
      name: sec.name,
      classId: sec.classId,
      className: cls.name,
      academicYearId: sec.academicYearId,
      academicYearName: yr.name,
    })
    .from(sec)
    .innerJoin(
      cls,
      and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
    )
    .innerJoin(
      yr,
      and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
    )
    .innerJoin(
      bp,
      and(eq(bp.tenantId, sec.tenantId), eq(bp.id, sec.branchProgramId)),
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
        eq(sec.tenantId, context.tenantId),
        eq(sec.branchProgramId, enrollment.branchProgramId),
        isNull(sec.archivedAt),
        isNull(cls.archivedAt),
        isNull(yr.archivedAt),
        isNull(bp.archivedAt),
        isNull(schema.branches.archivedAt),
        isNull(schema.programs.archivedAt),
        eq(schema.programs.academicModel, "school"),
      ),
    )
    .orderBy(
      desc(yr.startsOn),
      asc(cls.sortOrder),
      asc(cls.name),
      asc(sec.name),
    );
}

/**
 * Places an enrollment in a section for that section's academic year. If it already has a current placement in the
 * same year, that one ends and a new one starts ("moved"); if it is already in this very section nothing changes.
 * An optional short reason is kept with the new row, in the history and in the activity log.
 *
 * Locks, in the module's order: section, class, branch-program pair, year; then the enrollment.
 */
export async function placeEnrollmentInSection(
  db: Database,
  context: AccessContext,
  input: PlaceEnrollmentInput,
): Promise<{ change: "placed" | "moved" | "none"; id: string }> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  const data = placeEnrollmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const section = await lockSchoolSection(
      tx,
      context,
      data.sectionId,
      "share",
    );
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

    const [enrollment] = await tx
      .select({
        id: e.id,
        branchId: e.branchId,
        branchProgramId: e.branchProgramId,
        status: e.status,
      })
      .from(e)
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, data.enrollmentId)))
      .for("update");
    if (!enrollment || !canAccessBranch(context, enrollment.branchId)) {
      throw new EnrollmentNotFoundError();
    }
    if (enrollment.status !== "active") throw new EnrollmentNotActiveError();
    if (enrollment.branchProgramId !== pair.id) {
      throw new PlacementMismatchError();
    }

    const [current] = await tx
      .select({ id: p.id, sectionId: p.sectionId })
      .from(p)
      .where(
        and(
          eq(p.tenantId, context.tenantId),
          eq(p.enrollmentId, enrollment.id),
          eq(p.academicYearId, year.id),
          isNull(p.endedAt),
        ),
      )
      .for("update");
    if (current && current.sectionId === section.id) {
      return { change: "none" as const, id: current.id };
    }
    if (current) {
      // `now()` is the database's clock, so an ended row can never look older than its start.
      await tx
        .update(p)
        .set({
          endedAt: sql`now()`,
          endedByUserId: context.userId,
          endedReason: data.reason ?? null,
        })
        .where(and(eq(p.tenantId, context.tenantId), eq(p.id, current.id)));
    }
    const [created] = await tx
      .insert(p)
      .values({
        tenantId: context.tenantId,
        enrollmentId: enrollment.id,
        branchProgramId: pair.id,
        branchId: pair.branchId,
        academicYearId: year.id,
        classId: klass.id,
        sectionId: section.id,
        placedByUserId: context.userId,
        reason: data.reason ?? null,
      })
      .returning({ id: p.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: current
        ? "enrollment_placement.moved"
        : "enrollment_placement.placed",
      resourceType: "enrollment_placement",
      resourceId: created!.id,
      previousValues: current ? { sectionId: current.sectionId } : null,
      newValues: {
        enrollmentId: enrollment.id,
        academicYearId: year.id,
        classId: klass.id,
        sectionId: section.id,
      },
      reason: data.reason ?? null,
    });
    return {
      change: current ? ("moved" as const) : ("placed" as const),
      id: created!.id,
    };
  });
}

/**
 * Takes an enrollment out of its section for one year, for example when it was placed by mistake. The row is
 * kept as history. A short reason is required. Does nothing when there is no current placement in that year.
 * Needs `enrollments.manage` and the enrollment's branch.
 */
export async function removeEnrollmentPlacement(
  db: Database,
  context: AccessContext,
  input: RemovePlacementInput,
): Promise<{ change: "removed" | "none" }> {
  assertCan(context, "enrollments.manage");
  const data = removePlacementSchema.parse(input);
  return db.transaction(async (tx) => {
    const [enrollment] = await tx
      .select({ id: e.id, branchId: e.branchId })
      .from(e)
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, data.enrollmentId)))
      .for("update");
    if (!enrollment || !canAccessBranch(context, enrollment.branchId)) {
      throw new EnrollmentNotFoundError();
    }
    const [current] = await tx
      .select({ id: p.id, sectionId: p.sectionId })
      .from(p)
      .where(
        and(
          eq(p.tenantId, context.tenantId),
          eq(p.enrollmentId, enrollment.id),
          eq(p.academicYearId, data.academicYearId),
          isNull(p.endedAt),
        ),
      )
      .for("update");
    if (!current) return { change: "none" as const };
    await tx
      .update(p)
      .set({
        endedAt: sql`now()`,
        endedByUserId: context.userId,
        endedReason: data.reason,
      })
      .where(and(eq(p.tenantId, context.tenantId), eq(p.id, current.id)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "enrollment_placement.removed",
      resourceType: "enrollment_placement",
      resourceId: current.id,
      previousValues: {
        enrollmentId: enrollment.id,
        academicYearId: data.academicYearId,
        sectionId: current.sectionId,
      },
      reason: data.reason,
    });
    return { change: "removed" as const };
  });
}

/**
 * The students currently placed in one section: active enrollments only, by name. Needs `academics.read` and
 * `students.read`, and the section's branch.
 */
export async function listSectionRoster(
  db: Database,
  context: AccessContext,
  sectionId: string,
): Promise<SectionRosterEntry[]> {
  assertCan(context, "academics.read");
  assertCan(context, "students.read");
  const id = idSchema.safeParse(sectionId);
  if (!id.success) return [];
  return db
    .select({
      enrollmentId: p.enrollmentId,
      studentId: e.studentId,
      fullName: schema.students.fullName,
      admissionNumber: schema.students.admissionNumber,
      placedAt: p.placedAt,
    })
    .from(p)
    .innerJoin(e, and(eq(e.tenantId, p.tenantId), eq(e.id, p.enrollmentId)))
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, e.tenantId),
        eq(schema.students.id, e.studentId),
      ),
    )
    .where(
      and(
        eq(p.tenantId, context.tenantId),
        eq(p.sectionId, id.data),
        isNull(p.endedAt),
        eq(e.status, "active"),
        branchVisibility(context, p.branchId),
      ),
    )
    .orderBy(asc(schema.students.fullName), asc(p.id))
    .limit(ROSTER_LIMIT);
}

/**
 * How many active students sit in each of the given sections now. Counts only, no names, so `academics.read` is
 * enough. Sections outside the person's branches count as zero.
 */
export async function countStudentsBySection(
  db: Database,
  context: AccessContext,
  sectionIds: string[],
): Promise<Map<string, number>> {
  assertCan(context, "academics.read");
  const ids = sectionIds.filter((value) => idSchema.safeParse(value).success);
  const result = new Map<string, number>();
  if (ids.length === 0) return result;
  const rows = await db
    .select({ sectionId: p.sectionId, students: count() })
    .from(p)
    .innerJoin(e, and(eq(e.tenantId, p.tenantId), eq(e.id, p.enrollmentId)))
    .where(
      and(
        eq(p.tenantId, context.tenantId),
        inArray(p.sectionId, ids),
        isNull(p.endedAt),
        eq(e.status, "active"),
        branchVisibility(context, p.branchId),
      ),
    )
    .groupBy(p.sectionId);
  for (const row of rows) result.set(row.sectionId, row.students);
  return result;
}
