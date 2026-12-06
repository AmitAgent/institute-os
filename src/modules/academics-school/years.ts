import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AcademicYearOverlapError,
  AcademicsArchivedError,
  AcademicsNotFoundError,
  DuplicateNameError,
} from "./errors";
import { todayInTimezone } from "./format";
import { auditBase, changedValues, isUniqueViolation } from "./shared";
import {
  academicYearSchema,
  idSchema,
  type AcademicYearInput,
} from "./validators";

/**
 * Academic years (Phase 12, ADR-0011, README §8.1 and §33.1). They belong to the institute, not to a branch.
 *
 * Reading needs `academics.read`. Changing needs `academics.manage` AND all-branch scope, because a year is shared by
 * every branch. Two active years may not overlap: that rule is checked here, under a per-institute lock so two people
 * saving at once cannot both pass it. Every change writes its audit row in the same transaction. Nothing is deleted.
 */
export type AcademicYearView = {
  id: string;
  name: string;
  /** YYYY-MM-DD. */
  startsOn: string;
  /** YYYY-MM-DD. */
  endsOn: string;
  archivedAt: Date | null;
};

const y = schema.academicYears;

const columns = {
  id: y.id,
  name: y.name,
  startsOn: y.startsOn,
  endsOn: y.endsOn,
  archivedAt: y.archivedAt,
};

/** Newest first, so the year people are working in is at the top. */
export async function listAcademicYears(
  db: Database,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<AcademicYearView[]> {
  assertCan(context, "academics.read");
  return db
    .select(columns)
    .from(y)
    .where(
      and(
        eq(y.tenantId, context.tenantId),
        options.includeArchived ? undefined : isNull(y.archivedAt),
      ),
    )
    .orderBy(desc(y.startsOn), asc(y.name));
}

/** A year of this institute, or null. "Does not exist" and "another institute's" look the same on purpose. */
export async function getAcademicYear(
  db: Database,
  context: AccessContext,
  yearId: string,
): Promise<AcademicYearView | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(yearId);
  if (!id.success) return null;
  const [row] = await db
    .select(columns)
    .from(y)
    .where(and(eq(y.tenantId, context.tenantId), eq(y.id, id.data)));
  return row ?? null;
}

/**
 * The active year that contains today in the institute's own time zone, or null when none does (for example in the
 * weeks between two years). `now` is a parameter so tests do not depend on the clock.
 */
export async function getCurrentAcademicYear(
  db: Database,
  context: AccessContext,
  now: Date = new Date(),
): Promise<AcademicYearView | null> {
  assertCan(context, "academics.read");
  const [settings] = await db
    .select({ timezone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, context.tenantId));
  const today = todayInTimezone(now, settings?.timezone ?? "UTC");
  const [row] = await db
    .select(columns)
    .from(y)
    .where(
      and(
        eq(y.tenantId, context.tenantId),
        isNull(y.archivedAt),
        lte(y.startsOn, today),
        gte(y.endsOn, today),
      ),
    )
    .orderBy(desc(y.startsOn))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------- writes

async function lockYear(tx: DbTransaction, tenantId: string, yearId: string) {
  const [row] = await tx
    .select()
    .from(y)
    .where(and(eq(y.tenantId, tenantId), eq(y.id, yearId)))
    .for("update");
  if (!row) throw new AcademicsNotFoundError("academic year");
  return row;
}

/** One lock per institute for the overlap rule. Released when the transaction ends. */
async function lockYearDates(tx: DbTransaction, tenantId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:academic_years`}, 0))`,
  );
}

async function assertNoOverlap(
  tx: DbTransaction,
  tenantId: string,
  range: { startsOn: string; endsOn: string },
  exceptYearId?: string,
) {
  const [clash] = await tx
    .select({ name: y.name })
    .from(y)
    .where(
      and(
        eq(y.tenantId, tenantId),
        isNull(y.archivedAt),
        exceptYearId ? ne(y.id, exceptYearId) : undefined,
        lte(y.startsOn, range.endsOn),
        gte(y.endsOn, range.startsOn),
      ),
    )
    .limit(1);
  if (clash) throw new AcademicYearOverlapError(clash.name);
}

export async function createAcademicYear(
  db: Database,
  context: AccessContext,
  input: AcademicYearInput,
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "academics.manage");
  const data = academicYearSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      await lockYearDates(tx, context.tenantId);
      await assertNoOverlap(tx, context.tenantId, data);
      const [created] = await tx
        .insert(y)
        .values({ tenantId: context.tenantId, ...data })
        .returning({ id: y.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "academic_year.created",
        resourceType: "academic_year",
        resourceId: created!.id,
        newValues: { ...data },
      });
      return { id: created!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "academic_years_tenant_name_lower_key")) {
      throw new DuplicateNameError("academic year");
    }
    throw error;
  }
}

export async function updateAcademicYear(
  db: Database,
  context: AccessContext,
  yearId: string,
  input: AcademicYearInput,
): Promise<{ change: "updated" | "none" }> {
  assertCanAcrossAllBranches(context, "academics.manage");
  const id = idSchema.safeParse(yearId);
  if (!id.success) throw new AcademicsNotFoundError("academic year");
  const data = academicYearSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      await lockYearDates(tx, context.tenantId);
      const current = await lockYear(tx, context.tenantId, id.data);
      if (current.archivedAt) throw new AcademicsArchivedError("academic year");
      const { previous, next } = changedValues(current, data);
      if (Object.keys(next).length === 0) return { change: "none" as const };
      if ("startsOn" in next || "endsOn" in next) {
        await assertNoOverlap(tx, context.tenantId, data, id.data);
      }
      await tx
        .update(y)
        .set(data)
        .where(and(eq(y.tenantId, context.tenantId), eq(y.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "academic_year.updated",
        resourceType: "academic_year",
        resourceId: id.data,
        previousValues: previous,
        newValues: next,
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, "academic_years_tenant_name_lower_key")) {
      throw new DuplicateNameError("academic year");
    }
    throw error;
  }
}

async function setYearArchived(
  db: Database,
  context: AccessContext,
  yearId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCanAcrossAllBranches(context, "academics.manage");
  const id = idSchema.safeParse(yearId);
  if (!id.success) throw new AcademicsNotFoundError("academic year");
  return db.transaction(async (tx) => {
    await lockYearDates(tx, context.tenantId);
    const current = await lockYear(tx, context.tenantId, id.data);
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    // Bringing a year back must not recreate an overlap with a year that was added since.
    if (!archive) await assertNoOverlap(tx, context.tenantId, current, id.data);
    await tx
      .update(y)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(y.tenantId, context.tenantId), eq(y.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "academic_year.archived" : "academic_year.restored",
      resourceType: "academic_year",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

/**
 * Hides a year from new work. Nothing else changes: its sections stay, and anything already placed in it keeps its
 * history. Later phases that place students must refuse an archived year.
 */
export const archiveAcademicYear = (
  db: Database,
  context: AccessContext,
  yearId: string,
) => setYearArchived(db, context, yearId, true);

export const restoreAcademicYear = (
  db: Database,
  context: AccessContext,
  yearId: string,
) => setYearArchived(db, context, yearId, false);
