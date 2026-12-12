import { and, asc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { ScheduleKind } from "@/lib/db/schema/finance";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  activePolicy,
  ApprovalRequiredError,
} from "@/modules/tasks-approvals/policies";
import { PairUnavailableError } from "@/modules/academics-school/errors";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
  lockUsablePair,
} from "@/modules/academics-school/shared";
import {
  assertCan,
  assertCanAcrossAllBranches,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  DuplicateFeeHeadError,
  DuplicateFeeStructureError,
  FeePairUnavailableError,
  FeeTargetMismatchError,
  FinanceArchivedError,
  FinanceNotFoundError,
} from "./errors";
import {
  feeHeadSchema,
  feeStructureSchema,
  feeStructureTermsSchema,
  idSchema,
  type FeeHeadInput,
  type FeeStructureInput,
  type FeeStructureTermsInput,
} from "./validators";

/**
 * Fee configuration (Phase 15A.1, README §10.1-10.3, ADR-0017).
 *
 * - Reading needs `fees.read`. Structures are shown only in the person's branches; fee heads are institute-wide.
 * - Changing needs `fees.configure`, which only the owner role has until the approval engine (Phase 27, README §5.5
 *   "Change fee structure: owner approval"). Fee heads are institute-wide, so changing them also needs all branches.
 * - The institute, and a structure's branch, always come from the server. Nothing is deleted: rows are archived.
 * - The activity log records amounts (that is the point of an audit trail), but nothing here writes to the console.
 */
export type FeeHeadView = { id: string; name: string; archivedAt: Date | null };

export type FeeStructureView = {
  id: string;
  name: string;
  feeHeadId: string;
  feeHeadName: string;
  branchProgramId: string;
  branchId: string;
  branchName: string;
  programName: string;
  academicYearId: string | null;
  academicYearName: string | null;
  classId: string | null;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  amountPaise: number;
  currency: string;
  scheduleKind: ScheduleKind;
  intervalMonths: number | null;
  dueDay: number | null;
  archivedAt: Date | null;
};

const h = schema.feeHeads;
const fs = schema.feeStructures;
const HEAD_NAME_KEY = "fee_heads_tenant_name_lower_key";
const STRUCTURE_TARGET_KEY = "fee_structures_active_target_key";

// ---------------------------------------------------------------------------------------------------------------------
// Fee heads

export async function listFeeHeads(
  db: Database,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<FeeHeadView[]> {
  assertCan(context, "fees.read");
  return db
    .select({ id: h.id, name: h.name, archivedAt: h.archivedAt })
    .from(h)
    .where(
      and(
        eq(h.tenantId, context.tenantId),
        options.includeArchived ? undefined : isNull(h.archivedAt),
      ),
    )
    .orderBy(asc(h.name));
}

export async function getFeeHead(
  db: Database,
  context: AccessContext,
  feeHeadId: string,
): Promise<FeeHeadView | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(feeHeadId);
  if (!id.success) return null;
  const [row] = await db
    .select({ id: h.id, name: h.name, archivedAt: h.archivedAt })
    .from(h)
    .where(and(eq(h.tenantId, context.tenantId), eq(h.id, id.data)));
  return row ?? null;
}

export async function createFeeHead(
  db: Database,
  context: AccessContext,
  input: FeeHeadInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "fees.configure");
  const data = feeHeadSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(h)
        .values({ tenantId: context.tenantId, name: data.name })
        .returning({ id: h.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "fee_head.created",
        resourceType: "fee_head",
        resourceId: row!.id,
        newValues: { name: data.name },
      });
      return { id: row!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, HEAD_NAME_KEY))
      throw new DuplicateFeeHeadError();
    throw error;
  }
}

async function lockHead(tx: DbTransaction, context: AccessContext, id: string) {
  const [row] = await tx
    .select()
    .from(h)
    .where(and(eq(h.tenantId, context.tenantId), eq(h.id, id)))
    .for("update");
  if (!row) throw new FinanceNotFoundError("fee head");
  return row;
}

export async function renameFeeHead(
  db: Database,
  context: AccessContext,
  feeHeadId: string,
  input: FeeHeadInput,
): Promise<{ change: "updated" | "none" }> {
  assertCanAcrossAllBranches(context, "fees.configure");
  const id = idSchema.safeParse(feeHeadId);
  if (!id.success) throw new FinanceNotFoundError("fee head");
  const data = feeHeadSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const current = await lockHead(tx, context, id.data);
      if (current.archivedAt) throw new FinanceArchivedError("fee head");
      if (current.name === data.name) return { change: "none" as const };
      await tx
        .update(h)
        .set({ name: data.name })
        .where(and(eq(h.tenantId, context.tenantId), eq(h.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "fee_head.updated",
        resourceType: "fee_head",
        resourceId: id.data,
        previousValues: { name: current.name },
        newValues: { name: data.name },
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, HEAD_NAME_KEY))
      throw new DuplicateFeeHeadError();
    throw error;
  }
}

async function setHeadArchived(
  db: Database,
  context: AccessContext,
  feeHeadId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCanAcrossAllBranches(context, "fees.configure");
  const id = idSchema.safeParse(feeHeadId);
  if (!id.success) throw new FinanceNotFoundError("fee head");
  return db.transaction(async (tx) => {
    const current = await lockHead(tx, context, id.data);
    if (Boolean(current.archivedAt) === archive)
      return { change: "none" as const };
    await tx
      .update(h)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(h.tenantId, context.tenantId), eq(h.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "fee_head.archived" : "fee_head.restored",
      resourceType: "fee_head",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

/** Archiving a head hides it from new structures. Its existing structures keep working until archived themselves. */
export const archiveFeeHead = (
  db: Database,
  context: AccessContext,
  id: string,
) => setHeadArchived(db, context, id, true);
export const restoreFeeHead = (
  db: Database,
  context: AccessContext,
  id: string,
) => setHeadArchived(db, context, id, false);

// ---------------------------------------------------------------------------------------------------------------------
// Fee structures

function joinedStructures(db: Database) {
  const bp = schema.branchPrograms;
  return db
    .select({
      id: fs.id,
      name: fs.name,
      feeHeadId: fs.feeHeadId,
      feeHeadName: h.name,
      branchProgramId: fs.branchProgramId,
      branchId: fs.branchId,
      branchName: schema.branches.name,
      programName: schema.programs.name,
      academicYearId: fs.academicYearId,
      academicYearName: schema.academicYears.name,
      classId: fs.classId,
      className: schema.schoolClasses.name,
      courseId: fs.courseId,
      courseName: schema.coachingCourses.name,
      amountPaise: fs.amountPaise,
      currency: fs.currency,
      scheduleKind: fs.scheduleKind,
      intervalMonths: fs.intervalMonths,
      dueDay: fs.dueDay,
      archivedAt: fs.archivedAt,
    })
    .from(fs)
    .innerJoin(h, and(eq(h.tenantId, fs.tenantId), eq(h.id, fs.feeHeadId)))
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, fs.tenantId),
        eq(schema.branches.id, fs.branchId),
      ),
    )
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fs.tenantId), eq(bp.id, fs.branchProgramId)),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, fs.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    )
    .leftJoin(
      schema.academicYears,
      and(
        eq(schema.academicYears.tenantId, fs.tenantId),
        eq(schema.academicYears.id, fs.academicYearId),
      ),
    )
    .leftJoin(
      schema.schoolClasses,
      and(
        eq(schema.schoolClasses.tenantId, fs.tenantId),
        eq(schema.schoolClasses.id, fs.classId),
      ),
    )
    .leftJoin(
      schema.coachingCourses,
      and(
        eq(schema.coachingCourses.tenantId, fs.tenantId),
        eq(schema.coachingCourses.id, fs.courseId),
      ),
    );
}

type StructureRow = Awaited<ReturnType<typeof joinedStructures>>[number];
const toView = (row: StructureRow): FeeStructureView => ({
  ...row,
  scheduleKind: row.scheduleKind as ScheduleKind,
});

export async function listFeeStructures(
  db: Database,
  context: AccessContext,
  options: { branchProgramId?: string; includeArchived?: boolean } = {},
): Promise<FeeStructureView[]> {
  assertCan(context, "fees.read");
  let pairFilter;
  if (options.branchProgramId !== undefined) {
    const id = idSchema.safeParse(options.branchProgramId);
    if (!id.success) return [];
    pairFilter = eq(fs.branchProgramId, id.data);
  }
  const rows = await joinedStructures(db)
    .where(
      and(
        eq(fs.tenantId, context.tenantId),
        branchVisibility(context, fs.branchId),
        pairFilter,
        options.includeArchived ? undefined : isNull(fs.archivedAt),
      ),
    )
    .orderBy(
      asc(schema.branches.name),
      asc(schema.programs.name),
      asc(h.name),
      asc(fs.name),
    );
  return rows.map(toView);
}

export async function getFeeStructure(
  db: Database,
  context: AccessContext,
  structureId: string,
): Promise<FeeStructureView | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(structureId);
  if (!id.success) return null;
  const [row] = await joinedStructures(db).where(
    and(
      eq(fs.tenantId, context.tenantId),
      eq(fs.id, id.data),
      branchVisibility(context, fs.branchId),
    ),
  );
  return row ? toView(row) : null;
}

/** Checks the head, year, class and course a new structure points at, under shared locks. */
async function checkTarget(
  tx: DbTransaction,
  context: AccessContext,
  pair: { id: string; academicModel: string },
  data: {
    feeHeadId: string;
    academicYearId?: string | undefined;
    classId?: string | undefined;
    courseId?: string | undefined;
  },
) {
  const [head] = await tx
    .select({ archivedAt: h.archivedAt })
    .from(h)
    .where(and(eq(h.tenantId, context.tenantId), eq(h.id, data.feeHeadId)))
    .for("share");
  if (!head || head.archivedAt) throw new FeeTargetMismatchError("feeHeadId");
  if (data.academicYearId) {
    const y = schema.academicYears;
    const [year] = await tx
      .select({ archivedAt: y.archivedAt })
      .from(y)
      .where(
        and(eq(y.tenantId, context.tenantId), eq(y.id, data.academicYearId)),
      )
      .for("share");
    if (!year || year.archivedAt)
      throw new FeeTargetMismatchError("academicYearId");
  }
  if (data.classId) {
    const c = schema.schoolClasses;
    const [row] = await tx
      .select({ pair: c.branchProgramId, archivedAt: c.archivedAt })
      .from(c)
      .where(and(eq(c.tenantId, context.tenantId), eq(c.id, data.classId)))
      .for("share");
    if (
      !row ||
      row.archivedAt ||
      row.pair !== pair.id ||
      pair.academicModel !== "school"
    ) {
      throw new FeeTargetMismatchError("classId");
    }
  }
  if (data.courseId) {
    const c = schema.coachingCourses;
    const [row] = await tx
      .select({ pair: c.branchProgramId, archivedAt: c.archivedAt })
      .from(c)
      .where(and(eq(c.tenantId, context.tenantId), eq(c.id, data.courseId)))
      .for("share");
    if (
      !row ||
      row.archivedAt ||
      row.pair !== pair.id ||
      pair.academicModel !== "coaching"
    ) {
      throw new FeeTargetMismatchError("courseId");
    }
  }
}

async function lockUsable(
  tx: DbTransaction,
  context: AccessContext,
  pairId: string,
) {
  try {
    return await lockUsablePair(tx, context, pairId);
  } catch (error) {
    if (error instanceof PairUnavailableError)
      throw new FeePairUnavailableError();
    throw error;
  }
}

const termsColumns = (data: {
  name: string;
  amount: number;
  scheduleKind: ScheduleKind;
  intervalMonths?: number | undefined;
  dueDay?: number | undefined;
}) => ({
  name: data.name,
  amountPaise: data.amount,
  scheduleKind: data.scheduleKind,
  intervalMonths: data.intervalMonths ?? null,
  dueDay: data.dueDay ?? null,
});

export async function createFeeStructure(
  db: Database,
  context: AccessContext,
  input: FeeStructureInput,
): Promise<{ id: string }> {
  assertCan(context, "fees.configure");
  const data = feeStructureSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const pair = await lockUsable(tx, context, data.branchProgramId);
      await checkTarget(tx, context, pair, data);
      const terms = termsColumns(data);
      const [row] = await tx
        .insert(fs)
        .values({
          tenantId: context.tenantId,
          feeHeadId: data.feeHeadId,
          branchProgramId: pair.id,
          branchId: pair.branchId,
          academicYearId: data.academicYearId ?? null,
          classId: data.classId ?? null,
          courseId: data.courseId ?? null,
          ...terms,
        })
        .returning({ id: fs.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "fee_structure.created",
        resourceType: "fee_structure",
        resourceId: row!.id,
        newValues: {
          feeHeadId: data.feeHeadId,
          branchProgramId: pair.id,
          academicYearId: data.academicYearId ?? null,
          classId: data.classId ?? null,
          courseId: data.courseId ?? null,
          ...terms,
        },
      });
      return { id: row!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, STRUCTURE_TARGET_KEY))
      throw new DuplicateFeeStructureError();
    throw error;
  }
}

async function lockStructure(
  tx: DbTransaction,
  context: AccessContext,
  id: string,
) {
  const [row] = await tx
    .select()
    .from(fs)
    .where(and(eq(fs.tenantId, context.tenantId), eq(fs.id, id)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new FinanceNotFoundError("fee structure");
  }
  return row;
}

export type FeeTerms = ReturnType<typeof termsColumns>;

/** Validates terms from a form or a stored approval request. */
export function parseFeeTerms(input: FeeStructureTermsInput): FeeTerms {
  return termsColumns(feeStructureTermsSchema.parse(input));
}

/**
 * Changes a structure's name, amount and schedule. Its head and target (pair, year, class, course) are fixed: to move
 * a fee, archive it and add a new one. Invoices already issued (Phase 16) keep the amount they were issued with.
 *
 * Owner-only (`fees.configure`, 15A.1) while the institute has no approval policy for fee changes. With one (Phase
 * 27B), this refuses: the change goes through an approval request instead (`changeFeeStructure`).
 */
export async function updateFeeStructure(
  db: Database,
  context: AccessContext,
  structureId: string,
  input: FeeStructureTermsInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "fees.configure");
  const id = idSchema.safeParse(structureId);
  if (!id.success) throw new FinanceNotFoundError("fee structure");
  const terms = parseFeeTerms(input);
  return db.transaction(async (tx) => {
    if (await activePolicy(tx, context.tenantId, "fee_structure.update"))
      throw new ApprovalRequiredError();
    return applyFeeStructureTerms(tx, context, id.data, terms);
  });
}

/** A structure's current terms and branch, for a change request. Same visibility as the structure. */
export async function feeStructureTermsFor(
  tx: DbTransaction,
  context: AccessContext,
  structureId: string,
) {
  const id = idSchema.safeParse(structureId);
  if (!id.success) throw new FinanceNotFoundError("fee structure");
  const current = await lockStructure(tx, context, id.data);
  if (current.archivedAt) throw new FinanceArchivedError("fee structure");
  return {
    id: current.id,
    branchId: current.branchId,
    terms: {
      name: current.name,
      amountPaise: current.amountPaise,
      scheduleKind: current.scheduleKind,
      intervalMonths: current.intervalMonths,
      dueDay: current.dueDay,
    } as FeeTerms,
  };
}

/**
 * Writes new terms inside the caller's transaction, with the audit row. NO permission check: `updateFeeStructure`
 * checks `fees.configure`; the approval engine checks the approver. `approval` links the audit row to its request.
 */
export async function applyFeeStructureTerms(
  tx: DbTransaction,
  context: AccessContext,
  structureId: string,
  terms: FeeTerms,
  approval?: { requestId: string },
): Promise<{ change: "updated" | "none" }> {
  const current = await lockStructure(tx, context, structureId);
  if (current.archivedAt) throw new FinanceArchivedError("fee structure");
  const before = {
    name: current.name,
    amountPaise: current.amountPaise,
    scheduleKind: current.scheduleKind,
    intervalMonths: current.intervalMonths,
    dueDay: current.dueDay,
  };
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(terms) as (keyof typeof terms)[]) {
    if (before[key] !== terms[key]) {
      previous[key] = before[key];
      next[key] = terms[key];
    }
  }
  if (Object.keys(next).length === 0) return { change: "none" as const };
  await tx
    .update(fs)
    .set(terms)
    .where(and(eq(fs.tenantId, context.tenantId), eq(fs.id, structureId)));
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "fee_structure.updated",
    resourceType: "fee_structure",
    resourceId: structureId,
    previousValues: previous,
    newValues: approval
      ? { ...next, approvalRequestId: approval.requestId }
      : next,
  });
  return { change: "updated" as const };
}

async function setStructureArchived(
  db: Database,
  context: AccessContext,
  structureId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "fees.configure");
  const id = idSchema.safeParse(structureId);
  if (!id.success) throw new FinanceNotFoundError("fee structure");
  try {
    return await db.transaction(async (tx) => {
      const current = await lockStructure(tx, context, id.data);
      if (Boolean(current.archivedAt) === archive)
        return { change: "none" as const };
      if (!archive) {
        const pair = await lockUsable(tx, context, current.branchProgramId);
        await checkTarget(tx, context, pair, {
          feeHeadId: current.feeHeadId,
          academicYearId: current.academicYearId ?? undefined,
          classId: current.classId ?? undefined,
          courseId: current.courseId ?? undefined,
        });
      }
      await tx
        .update(fs)
        .set({ archivedAt: archive ? new Date() : null })
        .where(and(eq(fs.tenantId, context.tenantId), eq(fs.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: archive ? "fee_structure.archived" : "fee_structure.restored",
        resourceType: "fee_structure",
        resourceId: id.data,
        previousValues: { archived: !archive },
        newValues: { archived: archive },
      });
      return {
        change: archive ? ("archived" as const) : ("restored" as const),
      };
    });
  } catch (error) {
    if (isUniqueViolation(error, STRUCTURE_TARGET_KEY))
      throw new DuplicateFeeStructureError();
    throw error;
  }
}

export const archiveFeeStructure = (
  db: Database,
  context: AccessContext,
  id: string,
) => setStructureArchived(db, context, id, true);
export const restoreFeeStructure = (
  db: Database,
  context: AccessContext,
  id: string,
) => setStructureArchived(db, context, id, false);
