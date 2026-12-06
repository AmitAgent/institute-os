import { and, asc, eq, isNull, max } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AcademicsArchivedError,
  AcademicsNotFoundError,
  DuplicateNameError,
} from "./errors";
import {
  auditBase,
  branchVisibility,
  changedValues,
  isUniqueViolation,
  lockUsablePair,
} from "./shared";
import {
  createClassSchema,
  idSchema,
  updateClassSchema,
  type CreateClassInput,
  type UpdateClassInput,
} from "./validators";

/**
 * School classes: Class 1, Class 2, ... (Phase 12, ADR-0011, README §8.1). A class belongs to one branch-program pair
 * of a SCHOOL-style program. The names and how many there are is data an owner edits; nothing here knows "1 to 10".
 *
 * Reading needs `academics.read` and shows only the branches the person works in. Changing needs `academics.manage`
 * and access to the class's branch. The institute always comes from the access context. A class, branch or pair of
 * another institute, or one outside the person's branches, gives the same "not found" as one that does not exist.
 * Archiving hides a class from new work and changes no other row. Nothing is deleted.
 */
export type SchoolClassView = {
  id: string;
  name: string;
  sortOrder: number;
  branchId: string;
  branchName: string;
  branchProgramId: string;
  programName: string;
  archivedAt: Date | null;
};

const c = schema.schoolClasses;

const columns = {
  id: c.id,
  name: c.name,
  sortOrder: c.sortOrder,
  branchId: c.branchId,
  branchName: schema.branches.name,
  branchProgramId: c.branchProgramId,
  programName: schema.programs.name,
  archivedAt: c.archivedAt,
};

function joined(db: Database) {
  return db
    .select(columns)
    .from(c)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, c.tenantId),
        eq(schema.branches.id, c.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, c.tenantId),
        eq(schema.branchPrograms.id, c.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, c.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    );
}

/** Classes in the branches this person works in, in display order. Needs `academics.read`. */
export async function listSchoolClasses(
  db: Database,
  context: AccessContext,
  options: { branchProgramId?: string; includeArchived?: boolean } = {},
): Promise<SchoolClassView[]> {
  assertCan(context, "academics.read");
  let pairFilter;
  if (options.branchProgramId !== undefined) {
    const id = idSchema.safeParse(options.branchProgramId);
    if (!id.success) return [];
    pairFilter = eq(c.branchProgramId, id.data);
  }
  return joined(db)
    .where(
      and(
        eq(c.tenantId, context.tenantId),
        branchVisibility(context, c.branchId),
        pairFilter,
        options.includeArchived ? undefined : isNull(c.archivedAt),
      ),
    )
    .orderBy(
      asc(schema.branches.name),
      asc(schema.programs.name),
      asc(c.sortOrder),
      asc(c.name),
    );
}

/** A class the person may see, or null. "Does not exist" and "not yours" look the same on purpose. */
export async function getSchoolClass(
  db: Database,
  context: AccessContext,
  classId: string,
): Promise<SchoolClassView | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(classId);
  if (!id.success) return null;
  const [row] = await joined(db).where(
    and(
      eq(c.tenantId, context.tenantId),
      eq(c.id, id.data),
      branchVisibility(context, c.branchId),
    ),
  );
  return row ?? null;
}

// ---------------------------------------------------------------- writes

/** Locks a class of this institute that the person may change, or says "not found". */
async function lockClass(
  tx: DbTransaction,
  context: AccessContext,
  classId: string,
  mode: "update" | "share",
) {
  const [row] = await tx
    .select()
    .from(c)
    .where(and(eq(c.tenantId, context.tenantId), eq(c.id, classId)))
    .for(mode);
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new AcademicsNotFoundError("class");
  }
  return row;
}

export { lockClass as lockSchoolClass };

async function nextSortOrder(
  tx: DbTransaction,
  tenantId: string,
  branchProgramId: string,
): Promise<number> {
  const [row] = await tx
    .select({ top: max(c.sortOrder) })
    .from(c)
    .where(
      and(eq(c.tenantId, tenantId), eq(c.branchProgramId, branchProgramId)),
    );
  return Math.min((row?.top ?? 0) + 1, 1000);
}

/**
 * Adds a class to a school-style program at a branch. The pair must exist in this institute, be active, be inside the
 * person's branches and use the school model, or the answer is the same refusal. Without a `sortOrder` it goes last.
 */
export async function createSchoolClass(
  db: Database,
  context: AccessContext,
  input: CreateClassInput,
): Promise<{ id: string }> {
  assertCan(context, "academics.manage");
  const data = createClassSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const pair = await lockUsablePair(tx, context, data.branchProgramId, {
        requireSchoolModel: true,
      });
      const sortOrder =
        data.sortOrder ?? (await nextSortOrder(tx, context.tenantId, pair.id));
      const [created] = await tx
        .insert(c)
        .values({
          tenantId: context.tenantId,
          branchProgramId: pair.id,
          branchId: pair.branchId,
          name: data.name,
          sortOrder,
        })
        .returning({ id: c.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_class.created",
        resourceType: "school_class",
        resourceId: created!.id,
        newValues: {
          branchProgramId: pair.id,
          branchId: pair.branchId,
          name: data.name,
          sortOrder,
        },
      });
      return { id: created!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "school_classes_pair_name_lower_key")) {
      throw new DuplicateNameError("class");
    }
    throw error;
  }
}

export async function updateSchoolClass(
  db: Database,
  context: AccessContext,
  classId: string,
  input: UpdateClassInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(classId);
  if (!id.success) throw new AcademicsNotFoundError("class");
  const data = updateClassSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const current = await lockClass(tx, context, id.data, "update");
      if (current.archivedAt) throw new AcademicsArchivedError("class");
      const wanted = {
        name: data.name,
        sortOrder: data.sortOrder ?? current.sortOrder,
      };
      const { previous, next } = changedValues(current, wanted);
      if (Object.keys(next).length === 0) return { change: "none" as const };
      await tx
        .update(c)
        .set(wanted)
        .where(and(eq(c.tenantId, context.tenantId), eq(c.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "school_class.updated",
        resourceType: "school_class",
        resourceId: id.data,
        previousValues: previous,
        newValues: next,
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, "school_classes_pair_name_lower_key")) {
      throw new DuplicateNameError("class");
    }
    throw error;
  }
}

async function setClassArchived(
  db: Database,
  context: AccessContext,
  classId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(classId);
  if (!id.success) throw new AcademicsNotFoundError("class");
  return db.transaction(async (tx) => {
    const current = await lockClass(tx, context, id.data, "update");
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    // Bringing a class back needs its branch and program to be usable again.
    if (!archive) {
      await lockUsablePair(tx, context, current.branchProgramId, {
        requireSchoolModel: true,
      });
    }
    await tx
      .update(c)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(c.tenantId, context.tenantId), eq(c.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "school_class.archived" : "school_class.restored",
      resourceType: "school_class",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

/**
 * Hides a class from new work. Its sections stay as they are (archiving never cascades), so Phase 12B's placement and
 * later phases must refuse an archived class or a section whose class is archived.
 */
export const archiveSchoolClass = (
  db: Database,
  context: AccessContext,
  classId: string,
) => setClassArchived(db, context, classId, true);

export const restoreSchoolClass = (
  db: Database,
  context: AccessContext,
  classId: string,
) => setClassArchived(db, context, classId, false);
