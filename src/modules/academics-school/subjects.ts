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
  createSubjectSchema,
  idSchema,
  updateSubjectSchema,
  type CreateSubjectInput,
  type UpdateSubjectInput,
} from "./validators";

/**
 * Subjects: English, Mathematics, ... (Phase 12, ADR-0011, README §8.1 and §33.4). A subject belongs to one
 * branch-program pair. Unlike classes it may sit under ANY program, because README §8.2 gives coaching subjects too.
 * Which classes teach which subject, and which teacher takes it, arrive with timetables and teacher assignments
 * (Phases 14 and 24); this phase only names them.
 *
 * Same rules as classes: reading needs `academics.read` and shows the person's own branches; changing needs
 * `academics.manage` and the subject's branch; the institute comes from the access context; archiving hides and
 * changes nothing else; nothing is deleted.
 */
export type SubjectView = {
  id: string;
  name: string;
  sortOrder: number;
  branchId: string;
  branchName: string;
  branchProgramId: string;
  programName: string;
  archivedAt: Date | null;
};

const s = schema.subjects;

const columns = {
  id: s.id,
  name: s.name,
  sortOrder: s.sortOrder,
  branchId: s.branchId,
  branchName: schema.branches.name,
  branchProgramId: s.branchProgramId,
  programName: schema.programs.name,
  archivedAt: s.archivedAt,
};

function joined(db: Database) {
  return db
    .select(columns)
    .from(s)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, s.tenantId),
        eq(schema.branches.id, s.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, s.tenantId),
        eq(schema.branchPrograms.id, s.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, s.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    );
}

export async function listSubjects(
  db: Database,
  context: AccessContext,
  options: { branchProgramId?: string; includeArchived?: boolean } = {},
): Promise<SubjectView[]> {
  assertCan(context, "academics.read");
  let pairFilter;
  if (options.branchProgramId !== undefined) {
    const id = idSchema.safeParse(options.branchProgramId);
    if (!id.success) return [];
    pairFilter = eq(s.branchProgramId, id.data);
  }
  return joined(db)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        branchVisibility(context, s.branchId),
        pairFilter,
        options.includeArchived ? undefined : isNull(s.archivedAt),
      ),
    )
    .orderBy(
      asc(schema.branches.name),
      asc(schema.programs.name),
      asc(s.sortOrder),
      asc(s.name),
    );
}

export async function getSubject(
  db: Database,
  context: AccessContext,
  subjectId: string,
): Promise<SubjectView | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(subjectId);
  if (!id.success) return null;
  const [row] = await joined(db).where(
    and(
      eq(s.tenantId, context.tenantId),
      eq(s.id, id.data),
      branchVisibility(context, s.branchId),
    ),
  );
  return row ?? null;
}

async function lockSubject(
  tx: DbTransaction,
  context: AccessContext,
  subjectId: string,
) {
  const [row] = await tx
    .select()
    .from(s)
    .where(and(eq(s.tenantId, context.tenantId), eq(s.id, subjectId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new AcademicsNotFoundError("subject");
  }
  return row;
}

export async function createSubject(
  db: Database,
  context: AccessContext,
  input: CreateSubjectInput,
): Promise<{ id: string }> {
  assertCan(context, "academics.manage");
  const data = createSubjectSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const pair = await lockUsablePair(tx, context, data.branchProgramId);
      let sortOrder = data.sortOrder;
      if (sortOrder === undefined) {
        const [row] = await tx
          .select({ top: max(s.sortOrder) })
          .from(s)
          .where(
            and(
              eq(s.tenantId, context.tenantId),
              eq(s.branchProgramId, pair.id),
            ),
          );
        sortOrder = Math.min((row?.top ?? 0) + 1, 1000);
      }
      const [created] = await tx
        .insert(s)
        .values({
          tenantId: context.tenantId,
          branchProgramId: pair.id,
          branchId: pair.branchId,
          name: data.name,
          sortOrder,
        })
        .returning({ id: s.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "subject.created",
        resourceType: "subject",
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
    if (isUniqueViolation(error, "subjects_pair_name_lower_key")) {
      throw new DuplicateNameError("subject");
    }
    throw error;
  }
}

export async function updateSubject(
  db: Database,
  context: AccessContext,
  subjectId: string,
  input: UpdateSubjectInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(subjectId);
  if (!id.success) throw new AcademicsNotFoundError("subject");
  const data = updateSubjectSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const current = await lockSubject(tx, context, id.data);
      if (current.archivedAt) throw new AcademicsArchivedError("subject");
      const wanted = {
        name: data.name,
        sortOrder: data.sortOrder ?? current.sortOrder,
      };
      const { previous, next } = changedValues(current, wanted);
      if (Object.keys(next).length === 0) return { change: "none" as const };
      await tx
        .update(s)
        .set(wanted)
        .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "subject.updated",
        resourceType: "subject",
        resourceId: id.data,
        previousValues: previous,
        newValues: next,
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, "subjects_pair_name_lower_key")) {
      throw new DuplicateNameError("subject");
    }
    throw error;
  }
}

async function setSubjectArchived(
  db: Database,
  context: AccessContext,
  subjectId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(subjectId);
  if (!id.success) throw new AcademicsNotFoundError("subject");
  return db.transaction(async (tx) => {
    const current = await lockSubject(tx, context, id.data);
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    if (!archive) await lockUsablePair(tx, context, current.branchProgramId);
    await tx
      .update(s)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "subject.archived" : "subject.restored",
      resourceType: "subject",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

export const archiveSubject = (
  db: Database,
  context: AccessContext,
  subjectId: string,
) => setSubjectArchived(db, context, subjectId, true);

export const restoreSubject = (
  db: Database,
  context: AccessContext,
  subjectId: string,
) => setSubjectArchived(db, context, subjectId, false);
