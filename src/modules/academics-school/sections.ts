import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { lockSchoolClass } from "./classes";
import {
  AcademicsArchivedError,
  AcademicsNotFoundError,
  DuplicateNameError,
  ParentArchivedError,
  SameYearError,
} from "./errors";
import {
  auditBase,
  branchVisibility,
  changedValues,
  isUniqueViolation,
  lockUsablePair,
} from "./shared";
import {
  copySectionsSchema,
  createSectionSchema,
  idSchema,
  updateSectionSchema,
  type CopySectionsInput,
  type CreateSectionInput,
  type UpdateSectionInput,
} from "./validators";

/**
 * School sections: A, B, C of a class in one academic year (Phase 12, ADR-0011, README §8.1). Section "A" of Class 5 in
 * 2026-27 is a different row from the same-named section in 2027-28, so a class teacher, a seat limit or a
 * promotion rule can differ between years.
 *
 * A section's branch and program are copied from its class by this service, never taken from the input, and the
 * database proves they match (composite key). Reading needs `academics.read` and shows the person's own branches.
 * Changing needs `academics.manage` and the section's branch. A class or year of another institute, or a class outside
 * the person's branches, gives the same "not found" as one that does not exist. Archiving hides a section and changes
 * no other row. Nothing is deleted.
 */
export type SchoolSectionView = {
  id: string;
  name: string;
  classId: string;
  className: string;
  classSortOrder: number;
  academicYearId: string;
  academicYearName: string;
  branchId: string;
  branchName: string;
  branchProgramId: string;
  programName: string;
  archivedAt: Date | null;
};

const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const yr = schema.academicYears;

const columns = {
  id: sec.id,
  name: sec.name,
  classId: sec.classId,
  className: cls.name,
  classSortOrder: cls.sortOrder,
  academicYearId: sec.academicYearId,
  academicYearName: yr.name,
  branchId: sec.branchId,
  branchName: schema.branches.name,
  branchProgramId: sec.branchProgramId,
  programName: schema.programs.name,
  archivedAt: sec.archivedAt,
};

function joined(db: Database) {
  return db
    .select(columns)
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
      schema.branches,
      and(
        eq(schema.branches.tenantId, sec.tenantId),
        eq(schema.branches.id, sec.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, sec.tenantId),
        eq(schema.branchPrograms.id, sec.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, sec.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    );
}

/** Sections in the branches this person works in: newest year first, then class order, then name. Needs `academics.read`. */
export async function listSchoolSections(
  db: Database,
  context: AccessContext,
  options: {
    academicYearId?: string;
    classId?: string;
    branchProgramId?: string;
    includeArchived?: boolean;
  } = {},
): Promise<SchoolSectionView[]> {
  assertCan(context, "academics.read");
  const filters = [];
  for (const [value, column] of [
    [options.academicYearId, sec.academicYearId],
    [options.classId, sec.classId],
    [options.branchProgramId, sec.branchProgramId],
  ] as const) {
    if (value === undefined) continue;
    const id = idSchema.safeParse(value);
    if (!id.success) return [];
    filters.push(eq(column, id.data));
  }
  return joined(db)
    .where(
      and(
        eq(sec.tenantId, context.tenantId),
        branchVisibility(context, sec.branchId),
        options.includeArchived ? undefined : isNull(sec.archivedAt),
        ...filters,
      ),
    )
    .orderBy(
      asc(schema.branches.name),
      asc(schema.programs.name),
      asc(yr.startsOn),
      asc(cls.sortOrder),
      asc(cls.name),
      asc(sec.name),
    );
}

export async function getSchoolSection(
  db: Database,
  context: AccessContext,
  sectionId: string,
): Promise<SchoolSectionView | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(sectionId);
  if (!id.success) return null;
  const [row] = await joined(db).where(
    and(
      eq(sec.tenantId, context.tenantId),
      eq(sec.id, id.data),
      branchVisibility(context, sec.branchId),
    ),
  );
  return row ?? null;
}

// ---------------------------------------------------------------- writes

async function lockYearShared(
  tx: DbTransaction,
  tenantId: string,
  yearId: string,
) {
  const [row] = await tx
    .select()
    .from(yr)
    .where(and(eq(yr.tenantId, tenantId), eq(yr.id, yearId)))
    .for("share");
  if (!row) throw new AcademicsNotFoundError("academic year");
  return row;
}

async function lockSection(
  tx: DbTransaction,
  context: AccessContext,
  sectionId: string,
  mode: "update" | "share" = "update",
) {
  const [row] = await tx
    .select()
    .from(sec)
    .where(and(eq(sec.tenantId, context.tenantId), eq(sec.id, sectionId)))
    .for(mode);
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new AcademicsNotFoundError("section");
  }
  return row;
}

// For placement (Phase 12B), which takes the same locks in the same order: section, class, pair, year.
export {
  lockSection as lockSchoolSection,
  lockYearShared as lockAcademicYearShared,
};

/**
 * Adds a section to a class for one academic year. Locks, in this order, the class, its branch-program pair and the
 * year, and refuses when any is missing, archived or outside the person's reach. Lock order is the same everywhere in
 * this module, so two people working at once cannot deadlock.
 */
export async function createSchoolSection(
  db: Database,
  context: AccessContext,
  input: CreateSectionInput,
): Promise<{ id: string }> {
  assertCan(context, "academics.manage");
  const data = createSectionSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const klass = await lockSchoolClass(tx, context, data.classId, "share");
      if (klass.archivedAt) throw new ParentArchivedError("class");
      const pair = await lockUsablePair(tx, context, klass.branchProgramId, {
        requireSchoolModel: true,
      });
      const year = await lockYearShared(
        tx,
        context.tenantId,
        data.academicYearId,
      );
      if (year.archivedAt) throw new ParentArchivedError("academic year");
      const [created] = await tx
        .insert(sec)
        .values({
          tenantId: context.tenantId,
          branchProgramId: pair.id,
          branchId: pair.branchId,
          classId: klass.id,
          academicYearId: year.id,
          name: data.name,
        })
        .returning({ id: sec.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_section.created",
        resourceType: "school_section",
        resourceId: created!.id,
        newValues: {
          classId: klass.id,
          academicYearId: year.id,
          branchId: pair.branchId,
          name: data.name,
        },
      });
      return { id: created!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "school_sections_unique_name_lower_key")) {
      throw new DuplicateNameError("section");
    }
    throw error;
  }
}

/** Renames a section. Its class and year cannot change (a trigger enforces it). */
export async function renameSchoolSection(
  db: Database,
  context: AccessContext,
  sectionId: string,
  input: UpdateSectionInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(sectionId);
  if (!id.success) throw new AcademicsNotFoundError("section");
  const data = updateSectionSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const current = await lockSection(tx, context, id.data);
      if (current.archivedAt) throw new AcademicsArchivedError("section");
      const { previous, next } = changedValues(current, data);
      if (Object.keys(next).length === 0) return { change: "none" as const };
      await tx
        .update(sec)
        .set(data)
        .where(and(eq(sec.tenantId, context.tenantId), eq(sec.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_section.updated",
        resourceType: "school_section",
        resourceId: id.data,
        previousValues: previous,
        newValues: next,
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, "school_sections_unique_name_lower_key")) {
      throw new DuplicateNameError("section");
    }
    throw error;
  }
}

async function setSectionArchived(
  db: Database,
  context: AccessContext,
  sectionId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(sectionId);
  if (!id.success) throw new AcademicsNotFoundError("section");
  return db.transaction(async (tx) => {
    const current = await lockSection(tx, context, id.data);
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    // Bringing a section back needs everything it hangs from to be usable.
    if (!archive) {
      const klass = await lockSchoolClass(
        tx,
        context,
        current.classId,
        "share",
      );
      if (klass.archivedAt) throw new ParentArchivedError("class");
      await lockUsablePair(tx, context, current.branchProgramId, {
        requireSchoolModel: true,
      });
      const year = await lockYearShared(
        tx,
        context.tenantId,
        current.academicYearId,
      );
      if (year.archivedAt) throw new ParentArchivedError("academic year");
    }
    await tx
      .update(sec)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(sec.tenantId, context.tenantId), eq(sec.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "school_section.archived" : "school_section.restored",
      resourceType: "school_section",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

export const archiveSchoolSection = (
  db: Database,
  context: AccessContext,
  sectionId: string,
) => setSectionArchived(db, context, sectionId, true);

export const restoreSchoolSection = (
  db: Database,
  context: AccessContext,
  sectionId: string,
) => setSectionArchived(db, context, sectionId, false);

/**
 * Copies one year's sections onto another year, so 30 sections are not typed again every April. For each of the
 * person's branches: every active section of an active class in the source year gets a section of the same name in the
 * target year, unless one is already there (so running it twice changes nothing). Sections whose class or program is
 * archived are left out and counted. Nothing in the source year changes, and no student is placed anywhere.
 *
 * Takes the locks in the module's order: classes, pairs, then the years (the target year must not be archived).
 */
export async function copySectionsToYear(
  db: Database,
  context: AccessContext,
  input: CopySectionsInput,
): Promise<{ created: number; existing: number; unavailable: number }> {
  assertCan(context, "academics.manage");
  const data = copySectionsSchema.parse(input);
  if (data.fromYearId === data.toYearId) throw new SameYearError();
  return db.transaction(async (tx) => {
    const candidates = await tx
      .select({
        classId: sec.classId,
        branchProgramId: sec.branchProgramId,
        branchId: sec.branchId,
        name: sec.name,
      })
      .from(sec)
      .where(
        and(
          eq(sec.tenantId, context.tenantId),
          eq(sec.academicYearId, data.fromYearId),
          isNull(sec.archivedAt),
          branchVisibility(context, sec.branchId),
          data.branchProgramId
            ? eq(sec.branchProgramId, data.branchProgramId)
            : undefined,
        ),
      );

    const classIds = [...new Set(candidates.map((row) => row.classId))].sort();
    const lockedClasses = classIds.length
      ? await tx
          .select({ id: cls.id, archivedAt: cls.archivedAt })
          .from(cls)
          .where(
            and(eq(cls.tenantId, context.tenantId), inArray(cls.id, classIds)),
          )
          .orderBy(asc(cls.id))
          .for("share")
      : [];
    const usableClasses = new Set(
      lockedClasses.filter((row) => !row.archivedAt).map((row) => row.id),
    );

    const pairIds = [
      ...new Set(candidates.map((row) => row.branchProgramId)),
    ].sort();
    const bp = schema.branchPrograms;
    const lockedPairs = pairIds.length
      ? await tx
          .select({
            id: bp.id,
            pairArchivedAt: bp.archivedAt,
            branchArchivedAt: schema.branches.archivedAt,
            programArchivedAt: schema.programs.archivedAt,
            academicModel: schema.programs.academicModel,
          })
          .from(bp)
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
            and(eq(bp.tenantId, context.tenantId), inArray(bp.id, pairIds)),
          )
          .orderBy(asc(bp.id))
          .for("share", { of: bp })
      : [];
    const usablePairs = new Set(
      lockedPairs
        .filter(
          (row) =>
            !row.pairArchivedAt &&
            !row.branchArchivedAt &&
            !row.programArchivedAt &&
            row.academicModel === "school",
        )
        .map((row) => row.id),
    );

    const years = await tx
      .select({ id: yr.id, archivedAt: yr.archivedAt })
      .from(yr)
      .where(
        and(
          eq(yr.tenantId, context.tenantId),
          inArray(yr.id, [data.fromYearId, data.toYearId]),
        ),
      )
      .orderBy(asc(yr.id))
      .for("share");
    const target = years.find((row) => row.id === data.toYearId);
    if (!target || years.length !== 2) {
      throw new AcademicsNotFoundError("academic year");
    }
    if (target.archivedAt) throw new ParentArchivedError("academic year");

    const usable = candidates.filter(
      (row) =>
        usableClasses.has(row.classId) && usablePairs.has(row.branchProgramId),
    );
    const inserted = usable.length
      ? await tx
          .insert(sec)
          .values(
            usable.map((row) => ({
              tenantId: context.tenantId,
              branchProgramId: row.branchProgramId,
              branchId: row.branchId,
              classId: row.classId,
              academicYearId: data.toYearId,
              name: row.name,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: sec.id })
      : [];
    const result = {
      created: inserted.length,
      existing: usable.length - inserted.length,
      unavailable: candidates.length - usable.length,
    };
    if (result.created > 0) {
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_section.copied",
        resourceType: "academic_year",
        resourceId: data.toYearId,
        newValues: { fromYearId: data.fromYearId, ...result },
      });
    }
    return result;
  });
}
