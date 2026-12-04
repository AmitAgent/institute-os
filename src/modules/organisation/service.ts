import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { AcademicModel } from "@/lib/db/schema";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  DuplicateCodeError,
  OrganisationArchivedError,
  OrganisationNotFoundError,
} from "./errors";
import {
  branchProgramSchema,
  createBranchSchema,
  createProgramSchema,
  idSchema,
  updateBranchSchema,
  updateProgramSchema,
  type CreateBranchInput,
  type CreateProgramInput,
  type UpdateBranchInput,
  type UpdateProgramInput,
} from "./validators";

/**
 * Branches, programs and the branch-program mapping (Phase 07, ADR-0006). The only way application code
 * reads or changes them.
 *
 * Every function takes an AccessContext. The tenant comes from it (the server's own resolution of the
 * request), never from the input, and every query filters by it; the composite foreign keys in the database
 * are a second layer. Reads are filtered to the branches a person may work in. Changes need the manage
 * permission AND an unlimited branch scope, because they reshape the whole institute. Every change writes
 * its audit row in the same transaction. Nothing is ever deleted: rows are archived.
 */

// ---------------------------------------------------------------- views

export type ProgramSummary = {
  id: string;
  code: string;
  name: string;
  academicModel: AcademicModel;
};

export type BranchSummary = { id: string; code: string; name: string };

export type BranchView = BranchSummary & {
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  archivedAt: Date | null;
  /** Programs currently offered here: active links to programs that are not archived. */
  programs: ProgramSummary[];
};

export type ProgramView = ProgramSummary & {
  description: string | null;
  archivedAt: Date | null;
  /** Branches that currently offer this program, limited to the ones the person may see. */
  branches: BranchSummary[];
};

type ListOptions = { includeArchived?: boolean };

// ---------------------------------------------------------------- scope helpers

/** `null` means every branch; otherwise the only branch ids this person may see. */
function visibleBranchIds(context: AccessContext): string[] | null {
  const scope = context.branchScope;
  if (scope.kind === "all") return null;
  if (scope.kind === "limited") return [...scope.branchIds];
  return []; // unknown scope: see nothing
}

function postgresError(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current === "object" && current !== null) {
      const candidate = current as {
        code?: unknown;
        constraint?: unknown;
        cause?: unknown;
      };
      if (typeof candidate.code === "string") {
        return {
          code: candidate.code,
          ...(typeof candidate.constraint === "string"
            ? { constraint: candidate.constraint }
            : {}),
        };
      }
      current = candidate.cause;
    } else {
      break;
    }
  }
  return {};
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const pg = postgresError(error);
  return pg.code === "23505" && pg.constraint === constraint;
}

// ---------------------------------------------------------------- branch reads

const branchColumns = {
  id: schema.branches.id,
  code: schema.branches.code,
  name: schema.branches.name,
  addressLine: schema.branches.addressLine,
  city: schema.branches.city,
  state: schema.branches.state,
  postalCode: schema.branches.postalCode,
  contactPhone: schema.branches.contactPhone,
  contactEmail: schema.branches.contactEmail,
  archivedAt: schema.branches.archivedAt,
};

async function withPrograms(
  db: Database,
  tenantId: string,
  rows: Omit<BranchView, "programs">[],
): Promise<BranchView[]> {
  if (rows.length === 0) return [];
  const links = await db
    .select({
      branchId: schema.branchPrograms.branchId,
      id: schema.programs.id,
      code: schema.programs.code,
      name: schema.programs.name,
      academicModel: schema.programs.academicModel,
    })
    .from(schema.branchPrograms)
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.id, schema.branchPrograms.programId),
        eq(schema.programs.tenantId, schema.branchPrograms.tenantId),
      ),
    )
    .where(
      and(
        eq(schema.branchPrograms.tenantId, tenantId),
        inArray(
          schema.branchPrograms.branchId,
          rows.map((r) => r.id),
        ),
        isNull(schema.branchPrograms.archivedAt),
        isNull(schema.programs.archivedAt),
      ),
    )
    .orderBy(asc(schema.programs.name), asc(schema.programs.code));
  const byBranch = new Map<string, ProgramSummary[]>();
  for (const link of links) {
    const list = byBranch.get(link.branchId) ?? [];
    list.push({
      id: link.id,
      code: link.code,
      name: link.name,
      academicModel: link.academicModel as AcademicModel,
    });
    byBranch.set(link.branchId, list);
  }
  return rows.map((row) => ({ ...row, programs: byBranch.get(row.id) ?? [] }));
}

export async function listBranches(
  db: Database,
  context: AccessContext,
  options: ListOptions = {},
): Promise<BranchView[]> {
  assertCan(context, "branches.read");
  const visible = visibleBranchIds(context);
  if (visible && visible.length === 0) return [];
  const rows = await db
    .select(branchColumns)
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        visible ? inArray(schema.branches.id, visible) : undefined,
        options.includeArchived
          ? undefined
          : isNull(schema.branches.archivedAt),
      ),
    )
    .orderBy(asc(schema.branches.name), asc(schema.branches.code));
  return withPrograms(db, context.tenantId, rows);
}

/** A branch the person may see, or null. "Does not exist" and "not yours" look the same on purpose. */
export async function getBranch(
  db: Database,
  context: AccessContext,
  branchId: string,
): Promise<BranchView | null> {
  assertCan(context, "branches.read");
  const id = idSchema.safeParse(branchId);
  if (!id.success || !canAccessBranch(context, id.data)) return null;
  const [row] = await db
    .select(branchColumns)
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, id.data),
      ),
    );
  if (!row) return null;
  const [view] = await withPrograms(db, context.tenantId, [row]);
  return view ?? null;
}

// ---------------------------------------------------------------- program reads

const programColumns = {
  id: schema.programs.id,
  code: schema.programs.code,
  name: schema.programs.name,
  description: schema.programs.description,
  academicModel: schema.programs.academicModel,
  archivedAt: schema.programs.archivedAt,
};

async function withBranches(
  db: Database,
  context: AccessContext,
  rows: Array<
    Omit<ProgramView, "branches" | "academicModel"> & {
      academicModel: string;
    }
  >,
): Promise<ProgramView[]> {
  if (rows.length === 0) return [];
  const visible = visibleBranchIds(context);
  const links =
    visible && visible.length === 0
      ? []
      : await db
          .select({
            programId: schema.branchPrograms.programId,
            id: schema.branches.id,
            code: schema.branches.code,
            name: schema.branches.name,
          })
          .from(schema.branchPrograms)
          .innerJoin(
            schema.branches,
            and(
              eq(schema.branches.id, schema.branchPrograms.branchId),
              eq(schema.branches.tenantId, schema.branchPrograms.tenantId),
            ),
          )
          .where(
            and(
              eq(schema.branchPrograms.tenantId, context.tenantId),
              inArray(
                schema.branchPrograms.programId,
                rows.map((r) => r.id),
              ),
              isNull(schema.branchPrograms.archivedAt),
              isNull(schema.branches.archivedAt),
              visible ? inArray(schema.branches.id, visible) : undefined,
            ),
          )
          .orderBy(asc(schema.branches.name), asc(schema.branches.code));
  const byProgram = new Map<string, BranchSummary[]>();
  for (const link of links) {
    const list = byProgram.get(link.programId) ?? [];
    list.push({ id: link.id, code: link.code, name: link.name });
    byProgram.set(link.programId, list);
  }
  return rows.map((row) => ({
    ...row,
    academicModel: row.academicModel as AcademicModel,
    branches: byProgram.get(row.id) ?? [],
  }));
}

/**
 * Programs a person with a limited branch scope may see: only those currently offered at one of their
 * branches. Returns null when there is no restriction.
 */
async function programIdsVisibleTo(
  db: Database,
  context: AccessContext,
): Promise<string[] | null> {
  const visible = visibleBranchIds(context);
  if (visible === null) return null;
  if (visible.length === 0) return [];
  const rows = await db
    .selectDistinct({ programId: schema.branchPrograms.programId })
    .from(schema.branchPrograms)
    .where(
      and(
        eq(schema.branchPrograms.tenantId, context.tenantId),
        inArray(schema.branchPrograms.branchId, visible),
        isNull(schema.branchPrograms.archivedAt),
      ),
    );
  return rows.map((r) => r.programId);
}

export async function listPrograms(
  db: Database,
  context: AccessContext,
  options: ListOptions = {},
): Promise<ProgramView[]> {
  assertCan(context, "programs.read");
  const visibleIds = await programIdsVisibleTo(db, context);
  if (visibleIds && visibleIds.length === 0) return [];
  const rows = await db
    .select(programColumns)
    .from(schema.programs)
    .where(
      and(
        eq(schema.programs.tenantId, context.tenantId),
        visibleIds ? inArray(schema.programs.id, visibleIds) : undefined,
        options.includeArchived
          ? undefined
          : isNull(schema.programs.archivedAt),
      ),
    )
    .orderBy(asc(schema.programs.name), asc(schema.programs.code));
  return withBranches(db, context, rows);
}

export async function getProgram(
  db: Database,
  context: AccessContext,
  programId: string,
): Promise<ProgramView | null> {
  assertCan(context, "programs.read");
  const id = idSchema.safeParse(programId);
  if (!id.success) return null;
  const visibleIds = await programIdsVisibleTo(db, context);
  if (visibleIds && !visibleIds.includes(id.data)) return null;
  const [row] = await db
    .select(programColumns)
    .from(schema.programs)
    .where(
      and(
        eq(schema.programs.tenantId, context.tenantId),
        eq(schema.programs.id, id.data),
      ),
    );
  if (!row) return null;
  const [view] = await withBranches(db, context, [row]);
  return view ?? null;
}

// ---------------------------------------------------------------- shared write helpers

const auditBase = (context: AccessContext) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  requestId: context.requestId ?? null,
});

async function lockBranch(
  tx: DbTransaction,
  tenantId: string,
  branchId: string,
  mode: "update" | "share",
) {
  const [row] = await tx
    .select()
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, tenantId),
        eq(schema.branches.id, branchId),
      ),
    )
    .for(mode);
  if (!row) throw new OrganisationNotFoundError("branch");
  return row;
}

async function lockProgram(
  tx: DbTransaction,
  tenantId: string,
  programId: string,
  mode: "update" | "share",
) {
  const [row] = await tx
    .select()
    .from(schema.programs)
    .where(
      and(
        eq(schema.programs.tenantId, tenantId),
        eq(schema.programs.id, programId),
      ),
    )
    .for(mode);
  if (!row) throw new OrganisationNotFoundError("program");
  return row;
}

/** Only the fields whose value actually changed, as previous and new objects. Empty when nothing changed. */
function diff<T extends Record<string, unknown>>(
  before: Record<string, unknown>,
  after: T,
): { previous: Record<string, unknown>; next: Record<string, unknown> } {
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (before[key] !== after[key]) {
      previous[key] = before[key];
      next[key] = after[key];
    }
  }
  return { previous, next };
}

// ---------------------------------------------------------------- branch writes

export async function createBranch(
  db: Database,
  context: AccessContext,
  input: CreateBranchInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "branches.manage");
  const data = createBranchSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(schema.branches)
        .values({ tenantId: context.tenantId, ...data })
        .returning({ id: schema.branches.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "branch.created",
        resourceType: "branch",
        resourceId: created!.id,
        newValues: { ...data },
      });
      return { id: created!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "branches_tenant_code_key")) {
      throw new DuplicateCodeError("branch");
    }
    throw error;
  }
}

export async function updateBranch(
  db: Database,
  context: AccessContext,
  branchId: string,
  input: UpdateBranchInput,
): Promise<{ change: "updated" | "none" }> {
  assertCanAcrossAllBranches(context, "branches.manage");
  const id = idSchema.safeParse(branchId);
  if (!id.success) throw new OrganisationNotFoundError("branch");
  const data = updateBranchSchema.parse(input);
  return db.transaction(async (tx) => {
    const current = await lockBranch(tx, context.tenantId, id.data, "update");
    if (current.archivedAt) throw new OrganisationArchivedError("branch");
    const { previous, next } = diff(current, data);
    if (Object.keys(next).length === 0) return { change: "none" as const };
    await tx
      .update(schema.branches)
      .set(data)
      .where(
        and(
          eq(schema.branches.tenantId, context.tenantId),
          eq(schema.branches.id, id.data),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "branch.updated",
      resourceType: "branch",
      resourceId: id.data,
      previousValues: previous,
      newValues: next,
    });
    return { change: "updated" as const };
  });
}

async function setBranchArchived(
  db: Database,
  context: AccessContext,
  branchId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCanAcrossAllBranches(context, "branches.manage");
  const id = idSchema.safeParse(branchId);
  if (!id.success) throw new OrganisationNotFoundError("branch");
  return db.transaction(async (tx) => {
    const current = await lockBranch(tx, context.tenantId, id.data, "update");
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    await tx
      .update(schema.branches)
      .set({ archivedAt: archive ? new Date() : null })
      .where(
        and(
          eq(schema.branches.tenantId, context.tenantId),
          eq(schema.branches.id, id.data),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "branch.archived" : "branch.restored",
      resourceType: "branch",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

/**
 * Archiving hides a branch from new work; nothing is deleted. Later phases (enrollments, classes, batches)
 * must refuse or warn here when active records still depend on the branch.
 */
export const archiveBranch = (
  db: Database,
  context: AccessContext,
  branchId: string,
) => setBranchArchived(db, context, branchId, true);

export const restoreBranch = (
  db: Database,
  context: AccessContext,
  branchId: string,
) => setBranchArchived(db, context, branchId, false);

// ---------------------------------------------------------------- program writes

export async function createProgram(
  db: Database,
  context: AccessContext,
  input: CreateProgramInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "programs.manage");
  const data = createProgramSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(schema.programs)
        .values({ tenantId: context.tenantId, ...data })
        .returning({ id: schema.programs.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "program.created",
        resourceType: "program",
        resourceId: created!.id,
        newValues: { ...data },
      });
      return { id: created!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "programs_tenant_code_key")) {
      throw new DuplicateCodeError("program");
    }
    throw error;
  }
}

export async function updateProgram(
  db: Database,
  context: AccessContext,
  programId: string,
  input: UpdateProgramInput,
): Promise<{ change: "updated" | "none" }> {
  assertCanAcrossAllBranches(context, "programs.manage");
  const id = idSchema.safeParse(programId);
  if (!id.success) throw new OrganisationNotFoundError("program");
  const data = updateProgramSchema.parse(input);
  return db.transaction(async (tx) => {
    const current = await lockProgram(tx, context.tenantId, id.data, "update");
    if (current.archivedAt) throw new OrganisationArchivedError("program");
    const { previous, next } = diff(current, data);
    if (Object.keys(next).length === 0) return { change: "none" as const };
    await tx
      .update(schema.programs)
      .set(data)
      .where(
        and(
          eq(schema.programs.tenantId, context.tenantId),
          eq(schema.programs.id, id.data),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "program.updated",
      resourceType: "program",
      resourceId: id.data,
      previousValues: previous,
      newValues: next,
    });
    return { change: "updated" as const };
  });
}

async function setProgramArchived(
  db: Database,
  context: AccessContext,
  programId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCanAcrossAllBranches(context, "programs.manage");
  const id = idSchema.safeParse(programId);
  if (!id.success) throw new OrganisationNotFoundError("program");
  return db.transaction(async (tx) => {
    const current = await lockProgram(tx, context.tenantId, id.data, "update");
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    await tx
      .update(schema.programs)
      .set({ archivedAt: archive ? new Date() : null })
      .where(
        and(
          eq(schema.programs.tenantId, context.tenantId),
          eq(schema.programs.id, id.data),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "program.archived" : "program.restored",
      resourceType: "program",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

/** Same rule as archiveBranch: later phases must guard against archiving a program that is still in use. */
export const archiveProgram = (
  db: Database,
  context: AccessContext,
  programId: string,
) => setProgramArchived(db, context, programId, true);

export const restoreProgram = (
  db: Database,
  context: AccessContext,
  programId: string,
) => setProgramArchived(db, context, programId, false);

// ---------------------------------------------------------------- branch-program mapping

/**
 * Offer a program at a branch. Both must belong to this institute and be active. Offering it again after
 * it was withdrawn reuses the same link row, so the pair keeps one stable id for later phases.
 */
export async function offerProgramAtBranch(
  db: Database,
  context: AccessContext,
  input: { branchId: string; programId: string },
): Promise<{ change: "offered" | "reoffered" | "none"; id: string }> {
  assertCanAcrossAllBranches(context, "branches.manage");
  const { branchId, programId } = parseMapping(input);
  return db.transaction(async (tx) => {
    const branch = await lockBranch(tx, context.tenantId, branchId, "share");
    const program = await lockProgram(tx, context.tenantId, programId, "share");
    if (branch.archivedAt) throw new OrganisationArchivedError("branch");
    if (program.archivedAt) throw new OrganisationArchivedError("program");

    const [existing] = await tx
      .select()
      .from(schema.branchPrograms)
      .where(linkOf(context.tenantId, branchId, programId))
      .for("update");

    if (!existing) {
      const [created] = await tx
        .insert(schema.branchPrograms)
        .values({ tenantId: context.tenantId, branchId, programId })
        .returning({ id: schema.branchPrograms.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "branch_program.offered",
        resourceType: "branch_program",
        resourceId: created!.id,
        newValues: { branchId, programId },
      });
      return { change: "offered" as const, id: created!.id };
    }
    if (!existing.archivedAt)
      return { change: "none" as const, id: existing.id };

    await tx
      .update(schema.branchPrograms)
      .set({ archivedAt: null })
      .where(eq(schema.branchPrograms.id, existing.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "branch_program.reoffered",
      resourceType: "branch_program",
      resourceId: existing.id,
      previousValues: { archived: true },
      newValues: { branchId, programId, archived: false },
    });
    return { change: "reoffered" as const, id: existing.id };
  });
}

/** Stop offering a program at a branch. The link is archived, not deleted. */
export async function withdrawProgramFromBranch(
  db: Database,
  context: AccessContext,
  input: { branchId: string; programId: string },
): Promise<{ change: "withdrawn" | "none" }> {
  assertCanAcrossAllBranches(context, "branches.manage");
  const { branchId, programId } = parseMapping(input);
  return db.transaction(async (tx) => {
    // Both must exist in this institute, so an id from another institute is "not found", not "nothing to do".
    await lockBranch(tx, context.tenantId, branchId, "share");
    await lockProgram(tx, context.tenantId, programId, "share");
    const [existing] = await tx
      .select()
      .from(schema.branchPrograms)
      .where(linkOf(context.tenantId, branchId, programId))
      .for("update");
    if (!existing || existing.archivedAt) return { change: "none" as const };
    await tx
      .update(schema.branchPrograms)
      .set({ archivedAt: new Date() })
      .where(eq(schema.branchPrograms.id, existing.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "branch_program.withdrawn",
      resourceType: "branch_program",
      resourceId: existing.id,
      previousValues: { branchId, programId, archived: false },
      newValues: { archived: true },
    });
    return { change: "withdrawn" as const };
  });
}

function parseMapping(input: { branchId: string; programId: string }) {
  const parsed = branchProgramSchema.safeParse(input);
  if (!parsed.success) {
    // A malformed id cannot belong to this institute.
    const badBranch = !idSchema.safeParse(input.branchId).success;
    throw new OrganisationNotFoundError(badBranch ? "branch" : "program");
  }
  return parsed.data;
}

const linkOf = (tenantId: string, branchId: string, programId: string) =>
  and(
    eq(schema.branchPrograms.tenantId, tenantId),
    eq(schema.branchPrograms.branchId, branchId),
    eq(schema.branchPrograms.programId, programId),
  );
