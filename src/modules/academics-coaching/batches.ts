import { and, asc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
  lockUsablePair,
} from "@/modules/academics-school/shared";
import {
  CoachingArchivedError,
  CoachingNotFoundError,
  CourseArchivedParentError,
  CourseUnavailableError,
  DuplicateCoachingNameError,
} from "./errors";
import {
  batchSchema,
  idSchema,
  updateBatchSchema,
  type BatchInput,
  type UpdateBatchInput,
} from "./validators";

/**
 * Coaching batches and their weekly timings (Phase 13A). A batch belongs to one course and has at least one weekly
 * slot. Students are assigned to batches in Phase 13B. Same rules as courses: `academics.read` to see, `academics.manage`
 * to change, institute from the access context, archive instead of delete.
 */
export type SlotView = {
  id: string;
  weekday: number;
  startsAt: string; // "HH:MM"
  endsAt: string; // "HH:MM"
  room: string | null;
};

export type BatchView = {
  id: string;
  name: string;
  capacity: number | null;
  courseId: string;
  courseName: string;
  branchId: string;
  archivedAt: Date | null;
};

export type BatchDetail = BatchView & { slots: SlotView[] };

const b = schema.coachingBatches;
const c = schema.coachingCourses;
const sl = schema.coachingBatchSlots;
const BATCH_NAME_KEY = "coaching_batches_course_name_lower_key";
const hhmm = (value: string) => value.slice(0, 5);

function joined(db: Database) {
  return db
    .select({
      id: b.id,
      name: b.name,
      capacity: b.capacity,
      courseId: b.courseId,
      courseName: c.name,
      branchId: c.branchId,
      archivedAt: b.archivedAt,
    })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)));
}

async function slotsOf(
  db: Database | DbTransaction,
  tenantId: string,
  batchId: string,
): Promise<SlotView[]> {
  const rows = await db
    .select({
      id: sl.id,
      weekday: sl.weekday,
      startsAt: sl.startsAt,
      endsAt: sl.endsAt,
      room: sl.room,
    })
    .from(sl)
    .where(and(eq(sl.tenantId, tenantId), eq(sl.batchId, batchId)))
    .orderBy(asc(sl.weekday), asc(sl.startsAt));
  return rows.map((r) => ({
    ...r,
    startsAt: hhmm(r.startsAt),
    endsAt: hhmm(r.endsAt),
  }));
}

export async function createBatch(
  db: Database,
  context: AccessContext,
  input: BatchInput,
) {
  assertCan(context, "academics.manage");
  const data = batchSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [course] = await tx
        .select()
        .from(c)
        .where(
          and(
            eq(c.tenantId, context.tenantId),
            eq(c.id, data.courseId),
            isNull(c.archivedAt),
          ),
        )
        .for("share");
      if (!course || !canAccessBranch(context, course.branchId))
        throw new CourseUnavailableError();
      await lockUsablePair(tx, context, course.branchProgramId);
      const [batch] = await tx
        .insert(b)
        .values({
          tenantId: context.tenantId,
          courseId: course.id,
          name: data.name,
          capacity: data.capacity,
        })
        .returning();
      await tx.insert(sl).values(
        data.slots.map((slot) => ({
          ...slot,
          tenantId: context.tenantId,
          batchId: batch!.id,
        })),
      );
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "coaching_batch.created",
        resourceType: "coaching_batch",
        resourceId: batch!.id,
        newValues: {
          name: data.name,
          courseId: course.id,
          capacity: data.capacity ?? null,
          slots: data.slots.length,
        },
      });
      return batch!;
    });
  } catch (error) {
    if (isUniqueViolation(error, BATCH_NAME_KEY))
      throw new DuplicateCoachingNameError("batch");
    throw error;
  }
}

export async function listBatches(
  db: Database,
  context: AccessContext,
  options: { courseId?: string; includeArchived?: boolean } = {},
): Promise<BatchView[]> {
  assertCan(context, "academics.read");
  let courseFilter;
  if (options.courseId !== undefined) {
    const id = idSchema.safeParse(options.courseId);
    if (!id.success) return [];
    courseFilter = eq(b.courseId, id.data);
  }
  return joined(db)
    .where(
      and(
        eq(b.tenantId, context.tenantId),
        branchVisibility(context, c.branchId),
        courseFilter,
        options.includeArchived ? undefined : isNull(b.archivedAt),
      ),
    )
    .orderBy(asc(c.name), asc(b.name));
}

export async function getBatch(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<BatchDetail | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(batchId);
  if (!id.success) return null;
  const [row] = await joined(db).where(
    and(
      eq(b.tenantId, context.tenantId),
      eq(b.id, id.data),
      branchVisibility(context, c.branchId),
    ),
  );
  if (!row) return null;
  return { ...row, slots: await slotsOf(db, context.tenantId, row.id) };
}

async function lockBatch(
  tx: DbTransaction,
  context: AccessContext,
  batchId: string,
) {
  const [row] = await tx
    .select({ batch: b, course: c })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)))
    .where(and(eq(b.tenantId, context.tenantId), eq(b.id, batchId)))
    .for("update", { of: b });
  if (!row || !canAccessBranch(context, row.course.branchId)) {
    throw new CoachingNotFoundError("batch");
  }
  return row;
}

/** Changes the name, the capacity and, when given, replaces the whole weekly timetable. */
export async function updateBatch(
  db: Database,
  context: AccessContext,
  batchId: string,
  input: UpdateBatchInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(batchId);
  if (!id.success) throw new CoachingNotFoundError("batch");
  const data = updateBatchSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const { batch, course } = await lockBatch(tx, context, id.data);
      if (batch.archivedAt) throw new CoachingArchivedError("batch");
      if (course.archivedAt) throw new CourseArchivedParentError();
      const capacity =
        data.capacity === undefined ? batch.capacity : data.capacity;
      const previous: Record<string, unknown> = {};
      const next: Record<string, unknown> = {};
      if (batch.name !== data.name) {
        previous.name = batch.name;
        next.name = data.name;
      }
      if (batch.capacity !== capacity) {
        previous.capacity = batch.capacity;
        next.capacity = capacity;
      }
      let slotsChanged = false;
      if (data.slots) {
        const before = JSON.stringify(
          (await slotsOf(tx, context.tenantId, batch.id)).map((s) => [
            s.weekday,
            s.startsAt,
            s.endsAt,
            s.room,
          ]),
        );
        const sorted = [...data.slots].sort(
          (x, y) =>
            x.weekday - y.weekday || x.startsAt.localeCompare(y.startsAt),
        );
        const after = JSON.stringify(
          sorted.map((s) => [s.weekday, s.startsAt, s.endsAt, s.room ?? null]),
        );
        slotsChanged = before !== after;
        if (slotsChanged) {
          await tx
            .delete(sl)
            .where(
              and(eq(sl.tenantId, context.tenantId), eq(sl.batchId, batch.id)),
            );
          await tx.insert(sl).values(
            data.slots.map((slot) => ({
              ...slot,
              tenantId: context.tenantId,
              batchId: batch.id,
            })),
          );
          previous.slots = "replaced";
          next.slots = data.slots.length;
        }
      }
      if (Object.keys(next).length === 0) return { change: "none" as const };
      if (batch.name !== data.name || batch.capacity !== capacity) {
        await tx
          .update(b)
          .set({ name: data.name, capacity })
          .where(and(eq(b.tenantId, context.tenantId), eq(b.id, batch.id)));
      }
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "coaching_batch.updated",
        resourceType: "coaching_batch",
        resourceId: batch.id,
        previousValues: previous,
        newValues: next,
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, BATCH_NAME_KEY))
      throw new DuplicateCoachingNameError("batch");
    throw error;
  }
}

async function setBatchArchived(
  db: Database,
  context: AccessContext,
  batchId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(batchId);
  if (!id.success) throw new CoachingNotFoundError("batch");
  return db.transaction(async (tx) => {
    const { batch, course } = await lockBatch(tx, context, id.data);
    if (Boolean(batch.archivedAt) === archive) {
      return { change: "none" as const };
    }
    if (!archive) {
      if (course.archivedAt) throw new CourseArchivedParentError();
      await lockUsablePair(tx, context, course.branchProgramId);
    }
    await tx
      .update(b)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(b.tenantId, context.tenantId), eq(b.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "coaching_batch.archived" : "coaching_batch.restored",
      resourceType: "coaching_batch",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

export const archiveBatch = (
  db: Database,
  context: AccessContext,
  batchId: string,
) => setBatchArchived(db, context, batchId, true);

export const restoreBatch = (
  db: Database,
  context: AccessContext,
  batchId: string,
) => setBatchArchived(db, context, batchId, false);
