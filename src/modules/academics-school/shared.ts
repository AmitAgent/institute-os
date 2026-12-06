import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema } from "@/lib/db";
import type { DbTransaction } from "@/modules/audit";
import {
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { NotSchoolProgramError, PairUnavailableError } from "./errors";

/** The audit fields every change shares. The institute and the actor always come from the access context. */
export const auditBase = (context: AccessContext) => ({
  tenantId: context.tenantId,
  actorUserId: context.userId,
  source: "app" as const,
  requestId: context.requestId ?? null,
});

/**
 * SQL for "only rows in the branches this person works in", or undefined when they work in all of them. A limited
 * person with no branches sees nothing (fail closed).
 */
export function branchVisibility(
  context: AccessContext,
  branchColumn: AnyPgColumn,
): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  if (scope.kind === "limited") {
    const ids = [...scope.branchIds];
    return ids.length === 0 ? sql`false` : inArray(branchColumn, ids);
  }
  return sql`false`;
}

function postgresError(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current !== "object" || current === null) break;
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
  }
  return {};
}

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const pg = postgresError(error);
  return pg.code === "23505" && pg.constraint === constraint;
}

/** The fields whose value changed, as previous and new objects. Both are empty when nothing changed. */
export function changedValues(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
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

export type LockedPair = {
  id: string;
  branchId: string;
  academicModel: string;
};

/**
 * Locks one branch-program pair (shared, so two people can add to it at once but nobody can archive it underneath
 * them) and checks it may be used. Refuses with ONE answer when the pair does not exist in this institute, is outside
 * the person's branches, or (unless `allowArchived`) is archived or sits on an archived branch or program. A pair of
 * the wrong academic model gets its own answer, but only after the person has proved they may see the pair.
 */
export async function lockUsablePair(
  tx: DbTransaction,
  context: AccessContext,
  branchProgramId: string,
  options: { requireSchoolModel?: boolean; allowArchived?: boolean } = {},
): Promise<LockedPair> {
  const pair = schema.branchPrograms;
  const [row] = await tx
    .select({
      id: pair.id,
      branchId: pair.branchId,
      pairArchivedAt: pair.archivedAt,
      branchArchivedAt: schema.branches.archivedAt,
      programArchivedAt: schema.programs.archivedAt,
      academicModel: schema.programs.academicModel,
    })
    .from(pair)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, pair.tenantId),
        eq(schema.branches.id, pair.branchId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, pair.tenantId),
        eq(schema.programs.id, pair.programId),
      ),
    )
    .where(
      and(eq(pair.tenantId, context.tenantId), eq(pair.id, branchProgramId)),
    )
    .for("share", { of: pair });
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new PairUnavailableError();
  }
  if (
    !options.allowArchived &&
    (row.pairArchivedAt || row.branchArchivedAt || row.programArchivedAt)
  ) {
    throw new PairUnavailableError();
  }
  if (options.requireSchoolModel && row.academicModel !== "school") {
    throw new NotSchoolProgramError();
  }
  return {
    id: row.id,
    branchId: row.branchId,
    academicModel: row.academicModel,
  };
}
