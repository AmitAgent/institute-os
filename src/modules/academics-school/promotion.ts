import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { EnrollmentNotFoundError } from "@/modules/students/errors";
import { AcademicsNotFoundError, PromotionTargetError } from "./errors";
import {
  assertPlaceable,
  endPlacement,
  insertPlacement,
  lockCurrentPlacement,
  lockEnrollment,
  lockPlacementTarget,
} from "./placement-rules";
import { listSectionRoster, type SectionRosterEntry } from "./placements";
import {
  getSchoolSection,
  listSchoolSections,
  lockSchoolSection,
  type SchoolSectionView,
} from "./sections";
import { auditBase } from "./shared";
import { promoteSectionSchema, type PromoteSectionInput } from "./validators";
import { listAcademicYears, type AcademicYearView } from "./years";

/**
 * Promoting a section: its students get a place in the next class for a later year, and their old place ends
 * (ADR-0088). It follows the placement rules of ADR-0012; nothing is deleted, so the old row stays as history.
 *
 * "The next class" is the active class with the next higher order in the same branch and program. Classes that share
 * that order (two streams, for example) are all offered. The highest class has none.
 *
 * Needs `enrollments.manage`, `academics.read` and `students.read`, and the branch of the sections. One run is one
 * transaction: an unexpected error leaves every student where they were.
 */
export const PROMOTION_REASON = "Promoted";

const cls = schema.schoolClasses;
const p = schema.enrollmentPlacements;
const e = schema.studentEnrollments;

async function nextClasses(
  db: DbExecutor,
  context: AccessContext,
  source: { classId: string; branchProgramId: string },
): Promise<{ id: string; name: string }[]> {
  const [from] = await db
    .select({ sortOrder: cls.sortOrder })
    .from(cls)
    .where(and(eq(cls.tenantId, context.tenantId), eq(cls.id, source.classId)));
  if (!from) return [];
  const higher = await db
    .select({ id: cls.id, name: cls.name, sortOrder: cls.sortOrder })
    .from(cls)
    .where(
      and(
        eq(cls.tenantId, context.tenantId),
        eq(cls.branchProgramId, source.branchProgramId),
        isNull(cls.archivedAt),
        gt(cls.sortOrder, from.sortOrder),
      ),
    )
    .orderBy(asc(cls.sortOrder), asc(cls.name));
  return higher
    .filter((c) => c.sortOrder === higher[0]!.sortOrder)
    .map(({ id, name }) => ({ id, name }));
}

export type PromotionOptions = {
  source: SchoolSectionView;
  sourceYear: AcademicYearView;
  /** Empty for the highest class. */
  nextClassNames: string[];
  /** Sections of the next class in later active years, earliest year first. */
  targets: SchoolSectionView[];
};

/** Where a section's students can be promoted to, or null when the person may not see the section. */
export async function getPromotionOptions(
  db: Database,
  context: AccessContext,
  sectionId: string,
): Promise<PromotionOptions | null> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  assertCan(context, "students.read");
  const source = await getSchoolSection(db, context, sectionId);
  if (!source) return null;
  const years = await listAcademicYears(db, context, { includeArchived: true });
  const sourceYear = years.find((y) => y.id === source.academicYearId)!;
  const later = new Set(
    years
      .filter((y) => !y.archivedAt && y.startsOn > sourceYear.startsOn)
      .map((y) => y.id),
  );
  const next = await nextClasses(db, context, source);
  const sections = await Promise.all(
    next.map((c) => listSchoolSections(db, context, { classId: c.id })),
  );
  const startOf = new Map(years.map((y) => [y.id, y.startsOn]));
  return {
    source,
    sourceYear,
    nextClassNames: next.map((c) => c.name),
    targets: sections
      .flat()
      .filter((s) => later.has(s.academicYearId))
      .sort((a, b) =>
        startOf
          .get(a.academicYearId)!
          .localeCompare(startOf.get(b.academicYearId)!),
      ),
  };
}

export type PromotionPreview = {
  source: SchoolSectionView;
  target: SchoolSectionView;
  /** Ticked, and will get a place in the target section. */
  promote: SectionRosterEntry[];
  /** Ticked, but already placed in the target year: that place is kept and only the old one ends. */
  alreadyPlaced: SectionRosterEntry[];
  /** Not ticked: nothing changes for them. */
  unticked: SectionRosterEntry[];
  /** Ticked, but no longer in the section, so they are left out. */
  gone: number;
};

/** What `promoteSection` would do now. Changes nothing. */
export async function previewPromotion(
  db: Database,
  context: AccessContext,
  input: PromoteSectionInput,
): Promise<PromotionPreview> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  assertCan(context, "students.read");
  const data = promoteSectionSchema.parse(input);
  const options = await getPromotionOptions(db, context, data.sectionId);
  if (!options) throw new AcademicsNotFoundError("section");
  const target = options.targets.find((t) => t.id === data.targetSectionId);
  if (!target) throw new PromotionTargetError();
  const roster = await listSectionRoster(db, context, data.sectionId);
  const placed = await db
    .select({ id: p.enrollmentId })
    .from(p)
    .where(
      and(
        eq(p.tenantId, context.tenantId),
        inArray(p.enrollmentId, data.enrollmentIds),
        eq(p.academicYearId, target.academicYearId),
        isNull(p.endedAt),
      ),
    );
  const alreadyIn = new Set(placed.map((row) => row.id));
  const wanted = new Set(data.enrollmentIds);
  const ticked = roster.filter((s) => wanted.has(s.enrollmentId));
  return {
    source: options.source,
    target,
    promote: ticked.filter((s) => !alreadyIn.has(s.enrollmentId)),
    alreadyPlaced: ticked.filter((s) => alreadyIn.has(s.enrollmentId)),
    unticked: roster.filter((s) => !wanted.has(s.enrollmentId)),
    gone: data.enrollmentIds.length - ticked.length,
  };
}

export type PromotionResult = {
  promoted: number;
  alreadyPlaced: number;
  /** Withdrawn, completed or moved out of the section since the list was shown. */
  skipped: number;
};

/**
 * Promotes the given students of a section. Every rule is checked again here, under locks (section, class, pair and
 * year of the target, then the enrollments in id order), so a stale preview or a double click cannot place anyone
 * twice. A student who was never in the section refuses the whole run with "not found".
 */
export async function promoteSection(
  db: Database,
  context: AccessContext,
  input: PromoteSectionInput,
): Promise<PromotionResult> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  assertCan(context, "students.read");
  const data = promoteSectionSchema.parse(input);
  return db.transaction(async (tx) => {
    const source = await lockSchoolSection(
      tx,
      context,
      data.sectionId,
      "share",
    );
    const target = await lockPlacementTarget(tx, context, data.targetSectionId);
    const [sourceYear] = await tx
      .select({ startsOn: schema.academicYears.startsOn })
      .from(schema.academicYears)
      .where(
        and(
          eq(schema.academicYears.tenantId, context.tenantId),
          eq(schema.academicYears.id, source.academicYearId),
        ),
      );
    const next = await nextClasses(tx, context, source);
    if (
      !next.some((c) => c.id === target.klass.id) ||
      target.year.startsOn <= sourceYear!.startsOn
    ) {
      throw new PromotionTargetError();
    }

    const known = await tx
      .selectDistinct({ id: p.enrollmentId })
      .from(p)
      .innerJoin(e, and(eq(e.tenantId, p.tenantId), eq(e.id, p.enrollmentId)))
      .where(
        and(
          eq(p.tenantId, context.tenantId),
          eq(p.sectionId, source.id),
          inArray(p.enrollmentId, data.enrollmentIds),
        ),
      );
    if (known.length !== data.enrollmentIds.length) {
      throw new EnrollmentNotFoundError();
    }

    const result: PromotionResult = {
      promoted: 0,
      alreadyPlaced: 0,
      skipped: 0,
    };
    let changed = false;
    for (const enrollmentId of data.enrollmentIds) {
      const enrollment = await lockEnrollment(tx, context, enrollmentId);
      if (enrollment.status !== "active") {
        result.skipped++;
        continue;
      }
      assertPlaceable(enrollment, target);
      const old = await lockCurrentPlacement(
        tx,
        context,
        enrollmentId,
        source.academicYearId,
      );
      const inSource = old?.sectionId === source.id;
      const already = await lockCurrentPlacement(
        tx,
        context,
        enrollmentId,
        target.year.id,
      );
      if (!inSource) {
        // Promoted by an earlier run or a second click, or moved to another section meanwhile.
        if (already && !old) result.alreadyPlaced++;
        else result.skipped++;
        continue;
      }
      changed = true;
      await endPlacement(tx, context, old.id, PROMOTION_REASON);
      const created = already
        ? null
        : await insertPlacement(
            tx,
            context,
            target,
            enrollmentId,
            PROMOTION_REASON,
          );
      if (created) result.promoted++;
      else result.alreadyPlaced++;
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: created
          ? "enrollment_placement.promoted"
          : "enrollment_placement.removed",
        resourceType: "enrollment_placement",
        resourceId: created?.id ?? old.id,
        previousValues: {
          enrollmentId,
          placementId: old.id,
          academicYearId: source.academicYearId,
          sectionId: source.id,
        },
        newValues: created
          ? {
              enrollmentId,
              academicYearId: target.year.id,
              classId: target.klass.id,
              sectionId: target.section.id,
            }
          : null,
        reason: PROMOTION_REASON,
      });
    }
    if (changed) {
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_section.promoted",
        resourceType: "school_section",
        resourceId: source.id,
        newValues: { targetSectionId: target.section.id, ...result },
      });
    }
    return result;
  });
}
