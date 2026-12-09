import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { DbTransaction } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CoachingNotFoundError } from "./errors";
import { idSchema } from "./validators";

/**
 * Seat rule (Phase 13B.2): a seat is a CURRENT assignment (ended_at is null) whose enrollment is ACTIVE.
 * A withdrawn enrollment frees its seat; reopening it takes the seat back and must pass the same check.
 * A batch with capacity null has no limit.
 *
 * Every function that changes seats must hold the batch row lock (FOR UPDATE) before counting.
 */
const a = schema.enrollmentBatchAssignments;
const e = schema.studentEnrollments;
const b = schema.coachingBatches;
const c = schema.coachingCourses;

export class BatchFullError extends Error {
  constructor() {
    super("This batch has no free seats.");
    this.name = "BatchFullError";
  }
}

/** Seats in use. Call only while holding the batch row lock. */
export async function countSeatsInUse(
  tx: DbTransaction,
  tenantId: string,
  batchId: string,
): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(a)
    .innerJoin(e, and(eq(e.tenantId, a.tenantId), eq(e.id, a.enrollmentId)))
    .where(
      and(
        eq(a.tenantId, tenantId),
        eq(a.batchId, batchId),
        isNull(a.endedAt),
        eq(e.status, "active"),
      ),
    );
  return row?.n ?? 0;
}

/** Throws BatchFullError when no seat is free. Call only while holding the batch row lock. */
export async function assertSeatFree(
  tx: DbTransaction,
  tenantId: string,
  batch: { id: string; capacity: number | null },
): Promise<void> {
  if (batch.capacity === null) return;
  const used = await countSeatsInUse(tx, tenantId, batch.id);
  if (used >= batch.capacity) throw new BatchFullError();
}

/** Ids of the batches an enrollment currently sits in (open assignments). Reads without locking. */
export async function openBatchIdsOf(
  tx: DbTransaction,
  tenantId: string,
  enrollmentId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ batchId: a.batchId })
    .from(a)
    .where(
      and(
        eq(a.tenantId, tenantId),
        eq(a.enrollmentId, enrollmentId),
        isNull(a.endedAt),
      ),
    );
  return rows.map((row) => row.batchId);
}

/** Locks batches FOR UPDATE in id order, so two callers locking several batches cannot lock them in opposite orders. */
export async function lockBatchesInOrder(
  tx: DbTransaction,
  tenantId: string,
  batchIds: string[],
): Promise<{ id: string; capacity: number | null }[]> {
  if (batchIds.length === 0) return [];
  return tx
    .select({ id: b.id, capacity: b.capacity })
    .from(b)
    .where(and(eq(b.tenantId, tenantId), inArray(b.id, batchIds)))
    .orderBy(asc(b.id))
    .for("update");
}

export type BatchSeats = {
  batchId: string;
  capacity: number | null;
  used: number;
  /** null when the batch has no limit. */
  free: number | null;
};

/** Read-only seat counts for screens. Same "not found" rule as the rest of the module. */
export async function getBatchSeats(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<BatchSeats> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(batchId);
  if (!id.success) throw new CoachingNotFoundError("batch");
  const [row] = await db
    .select({ id: b.id, capacity: b.capacity, branchId: c.branchId })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)))
    .where(and(eq(b.tenantId, context.tenantId), eq(b.id, id.data)));
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new CoachingNotFoundError("batch");
  }
  const used = await db.transaction((tx) =>
    countSeatsInUse(tx, context.tenantId, row.id),
  );
  return {
    batchId: row.id,
    capacity: row.capacity,
    used,
    free: row.capacity === null ? null : Math.max(row.capacity - used, 0),
  };
}
