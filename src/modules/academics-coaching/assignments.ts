import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  auditBase,
  branchVisibility,
  lockUsablePair,
} from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AlreadyAssignedError,
  AssignmentEnrollmentNotActiveError,
  AssignmentEnrollmentNotFoundError,
  AssignmentMismatchError,
  AssignmentNotFoundError,
  CoachingArchivedError,
  CoachingNotFoundError,
  CourseArchivedParentError,
} from "./errors";
import {
  assignBatchSchema,
  endAssignmentSchema,
  moveAssignmentSchema,
  type AssignBatchInput,
  type EndAssignmentInput,
  type MoveAssignmentInput,
} from "./assignment-validators";
import { assertSeatFree } from "./seats";
import { idSchema } from "./validators";

/**
 * Assigning an enrollment to coaching batches (Phase 13B.1, ADR-0013, README §8.2-8.3).
 *
 * An assignment belongs to an ENROLLMENT. One enrollment may sit in several batches at once, but only once per batch.
 * Moving ends the old row and adds a new one, so the table is also the history. Nothing is deleted. The caller names
 * a BATCH; the course, branch and program come from it, never from the input, and the database proves they agree with
 * the enrollment. A school-model enrollment can never match a coaching course's branch-program pair.
 *
 * Writing needs `enrollments.manage` and `academics.read`, plus access to the branch. A batch or enrollment of another
 * institute, or outside the person's branches, gives the same "not found" as one that does not exist.
 *
 * Seats (Phase 13B.2): the target batch row is locked FOR UPDATE, so every seat-changing write on one batch runs one
 * at a time. A new assignment or a move into a batch is refused with BatchFullError when no seat is free. See seats.ts.
 */
export type AssignmentView = {
  id: string;
  enrollmentId: string;
  batchId: string;
  batchName: string;
  courseId: string;
  courseName: string;
  assignedAt: Date;
  endedAt: Date | null;
  /** "ended" (taken out) or "moved" (replaced by another batch); null while current. */
  endReason: string | null;
  /** True while this is the assignment in force. */
  current: boolean;
};

const a = schema.enrollmentBatchAssignments;
const e = schema.studentEnrollments;
const b = schema.coachingBatches;
const c = schema.coachingCourses;

async function lockEnrollment(
  tx: DbTransaction,
  context: AccessContext,
  enrollmentId: string,
) {
  const [enrollment] = await tx
    .select({
      id: e.id,
      branchId: e.branchId,
      branchProgramId: e.branchProgramId,
      status: e.status,
    })
    .from(e)
    .where(and(eq(e.tenantId, context.tenantId), eq(e.id, enrollmentId)))
    .for("update");
  if (!enrollment || !canAccessBranch(context, enrollment.branchId)) {
    throw new AssignmentEnrollmentNotFoundError();
  }
  return enrollment;
}

/**
 * Locks a batch (exclusive, so seat counting is serialized) and its course (shared), and returns them after the
 * usability checks a NEW assignment needs.
 */
async function lockTargetBatch(
  tx: DbTransaction,
  context: AccessContext,
  batchId: string,
) {
  const [batch] = await tx
    .select()
    .from(b)
    .where(and(eq(b.tenantId, context.tenantId), eq(b.id, batchId)))
    .for("update");
  if (!batch) throw new CoachingNotFoundError("batch");
  const [course] = await tx
    .select()
    .from(c)
    .where(and(eq(c.tenantId, batch.tenantId), eq(c.id, batch.courseId)))
    .for("share");
  if (!course || !canAccessBranch(context, course.branchId)) {
    throw new CoachingNotFoundError("batch");
  }
  if (batch.archivedAt) throw new CoachingArchivedError("batch");
  if (course.archivedAt) throw new CourseArchivedParentError();
  const pair = await lockUsablePair(tx, context, course.branchProgramId);
  return { batch, course, pair };
}

async function openAssignment(
  tx: DbTransaction,
  context: AccessContext,
  enrollmentId: string,
  batchId: string,
) {
  const [row] = await tx
    .select({ id: a.id })
    .from(a)
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        eq(a.enrollmentId, enrollmentId),
        eq(a.batchId, batchId),
        isNull(a.endedAt),
      ),
    )
    .for("update");
  return row;
}

/**
 * Puts an enrollment in a batch. If it is already in that batch nothing changes (even when the batch is full). An
 * optional short reason is kept in the activity log (the row itself only records started_at and who assigned it).
 *
 * Locks, in order: batch (exclusive) and course (shared), branch-program pair, then the enrollment.
 */
export async function assignEnrollmentToBatch(
  db: Database,
  context: AccessContext,
  input: AssignBatchInput,
): Promise<{ change: "assigned" | "none"; id: string }> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  const data = assignBatchSchema.parse(input);
  return db.transaction(async (tx) => {
    const { batch, course, pair } = await lockTargetBatch(
      tx,
      context,
      data.batchId,
    );
    const enrollment = await lockEnrollment(tx, context, data.enrollmentId);
    if (enrollment.status !== "active") {
      throw new AssignmentEnrollmentNotActiveError();
    }
    if (enrollment.branchProgramId !== course.branchProgramId) {
      throw new AssignmentMismatchError();
    }
    const existing = await openAssignment(tx, context, enrollment.id, batch.id);
    if (existing) return { change: "none" as const, id: existing.id };
    await assertSeatFree(tx, context.tenantId, batch);
    const [created] = await tx
      .insert(a)
      .values({
        tenantId: context.tenantId,
        enrollmentId: enrollment.id,
        batchId: batch.id,
        courseId: course.id,
        branchProgramId: pair.id,
        branchId: pair.branchId,
        assignedByUserId: context.userId,
      })
      .returning({ id: a.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "enrollment_batch_assignment.assigned",
      resourceType: "enrollment_batch_assignment",
      resourceId: created!.id,
      newValues: {
        enrollmentId: enrollment.id,
        batchId: batch.id,
        courseId: course.id,
      },
      reason: data.reason ?? null,
    });
    return { change: "assigned" as const, id: created!.id };
  });
}

/**
 * Moves an enrollment from one batch to another: the old row ends and a new one starts, in one transaction. The old
 * batch may be archived (students can always leave it); the new one must be usable and have a free seat. Refuses
 * when the enrollment is already in the new batch. Only the target batch is locked, and the enrollment row
 * serializes everything else, so two opposite moves cannot deadlock.
 */
export async function moveEnrollmentBetweenBatches(
  db: Database,
  context: AccessContext,
  input: MoveAssignmentInput,
): Promise<{ change: "moved" | "none"; id: string }> {
  assertCan(context, "enrollments.manage");
  assertCan(context, "academics.read");
  const data = moveAssignmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const { batch, course, pair } = await lockTargetBatch(
      tx,
      context,
      data.toBatchId,
    );
    const enrollment = await lockEnrollment(tx, context, data.enrollmentId);
    if (enrollment.status !== "active") {
      throw new AssignmentEnrollmentNotActiveError();
    }
    if (enrollment.branchProgramId !== course.branchProgramId) {
      throw new AssignmentMismatchError();
    }
    if (data.fromBatchId === batch.id) {
      const same = await openAssignment(tx, context, enrollment.id, batch.id);
      if (!same) throw new AssignmentNotFoundError();
      return { change: "none" as const, id: same.id };
    }
    const current = await openAssignment(
      tx,
      context,
      enrollment.id,
      data.fromBatchId,
    );
    if (!current) throw new AssignmentNotFoundError();
    const already = await openAssignment(tx, context, enrollment.id, batch.id);
    if (already) throw new AlreadyAssignedError();
    await assertSeatFree(tx, context.tenantId, batch);
    // `now()` is the database's clock, so an ended row can never look older than its start.
    await tx
      .update(a)
      .set({
        endedAt: sql`now()`,
        endedByUserId: context.userId,
        endReason: "moved",
      })
      .where(and(eq(a.tenantId, context.tenantId), eq(a.id, current.id)));
    const [created] = await tx
      .insert(a)
      .values({
        tenantId: context.tenantId,
        enrollmentId: enrollment.id,
        batchId: batch.id,
        courseId: course.id,
        branchProgramId: pair.id,
        branchId: pair.branchId,
        assignedByUserId: context.userId,
      })
      .returning({ id: a.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "enrollment_batch_assignment.moved",
      resourceType: "enrollment_batch_assignment",
      resourceId: created!.id,
      previousValues: { batchId: data.fromBatchId },
      newValues: {
        enrollmentId: enrollment.id,
        batchId: batch.id,
        courseId: course.id,
      },
      reason: data.reason ?? null,
    });
    return { change: "moved" as const, id: created!.id };
  });
}

/**
 * Takes an enrollment out of one batch, for example when it was assigned by mistake. The row is kept as history. A
 * short reason is required. Does nothing when there is no current assignment. Works for archived batches and for
 * withdrawn enrollments, so cleanup is always possible. Ending frees the seat.
 */
export async function endBatchAssignment(
  db: Database,
  context: AccessContext,
  input: EndAssignmentInput,
): Promise<{ change: "ended" | "none" }> {
  assertCan(context, "enrollments.manage");
  const data = endAssignmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const enrollment = await lockEnrollment(tx, context, data.enrollmentId);
    const current = await openAssignment(
      tx,
      context,
      enrollment.id,
      data.batchId,
    );
    if (!current) return { change: "none" as const };
    await tx
      .update(a)
      .set({
        endedAt: sql`now()`,
        endedByUserId: context.userId,
        endReason: "ended",
      })
      .where(and(eq(a.tenantId, context.tenantId), eq(a.id, current.id)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "enrollment_batch_assignment.ended",
      resourceType: "enrollment_batch_assignment",
      resourceId: current.id,
      previousValues: {
        enrollmentId: enrollment.id,
        batchId: data.batchId,
      },
      reason: data.reason,
    });
    return { change: "ended" as const };
  });
}

/**
 * Every batch assignment an enrollment has had, newest first: the ones in force and the ones that ended. Needs
 * `students.read` and the enrollment's branch.
 */
export async function listAssignmentsForEnrollment(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<AssignmentView[]> {
  assertCan(context, "students.read");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new AssignmentEnrollmentNotFoundError();
  const [enrollment] = await db
    .select({ id: e.id })
    .from(e)
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        eq(e.id, id.data),
        branchVisibility(context, e.branchId),
      ),
    );
  if (!enrollment) throw new AssignmentEnrollmentNotFoundError();
  const rows = await db
    .select({
      id: a.id,
      enrollmentId: a.enrollmentId,
      batchId: a.batchId,
      batchName: b.name,
      courseId: a.courseId,
      courseName: c.name,
      assignedAt: a.startedAt,
      endedAt: a.endedAt,
      endReason: a.endReason,
    })
    .from(a)
    .innerJoin(b, and(eq(b.tenantId, a.tenantId), eq(b.id, a.batchId)))
    .innerJoin(c, and(eq(c.tenantId, a.tenantId), eq(c.id, a.courseId)))
    .where(
      and(eq(a.tenantId, context.tenantId), eq(a.enrollmentId, enrollment.id)),
    )
    .orderBy(desc(a.startedAt), desc(a.id));
  return rows.map((row) => ({ ...row, current: row.endedAt === null }));
}

/** A batch an enrollment could join now, with its seat count. The count is a hint for the screen; the write checks again under the lock. */
export type AssignableBatch = {
  id: string;
  name: string;
  courseName: string;
  capacity: number | null;
  used: number;
  /** null when the batch has no limit. */
  free: number | null;
};

/**
 * The batches an ACTIVE enrollment could be put in: open batches of open courses in the enrollment's own branch and
 * program, except the ones it is already in. Empty for a withdrawn or completed enrollment. Needs `students.read` and
 * `academics.read`, and the enrollment's branch.
 */
export async function listAssignableBatches(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<AssignableBatch[]> {
  assertCan(context, "students.read");
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new AssignmentEnrollmentNotFoundError();
  const [enrollment] = await db
    .select({
      id: e.id,
      branchProgramId: e.branchProgramId,
      status: e.status,
    })
    .from(e)
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        eq(e.id, id.data),
        branchVisibility(context, e.branchId),
      ),
    );
  if (!enrollment) throw new AssignmentEnrollmentNotFoundError();
  if (enrollment.status !== "active") return [];
  const joinedAlready = await db
    .select({ batchId: a.batchId })
    .from(a)
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        eq(a.enrollmentId, enrollment.id),
        isNull(a.endedAt),
      ),
    );
  const skip = new Set(joinedAlready.map((row) => row.batchId));
  const rows = await db
    .select({
      id: b.id,
      name: b.name,
      courseName: c.name,
      capacity: b.capacity,
      used: sql<number>`(
        select count(*)::int
        from ${a}
        inner join ${e} on ${e.tenantId} = ${a.tenantId} and ${e.id} = ${a.enrollmentId}
        where ${a.tenantId} = ${b.tenantId}
          and ${a.batchId} = ${b.id}
          and ${a.endedAt} is null
          and ${e.status} = 'active'
      )`,
    })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)))
    .where(
      and(
        eq(b.tenantId, context.tenantId),
        eq(c.branchProgramId, enrollment.branchProgramId),
        isNull(b.archivedAt),
        isNull(c.archivedAt),
        branchVisibility(context, c.branchId),
      ),
    )
    .orderBy(asc(c.name), asc(b.name));
  return rows
    .filter((row) => !skip.has(row.id))
    .map((row) => ({
      ...row,
      free: row.capacity === null ? null : Math.max(row.capacity - row.used, 0),
    }));
}

export type BatchRosterRow = {
  assignmentId: string;
  enrollmentId: string;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
  /** A withdrawn or completed enrollment keeps its row but holds no seat. */
  enrollmentStatus: string;
  assignedAt: Date;
};

/**
 * The students in a batch right now (open assignments), by name. Needs `academics.read` and `students.read`, and the
 * batch's branch. A batch of another institute or outside the person's branches gives the same "not found".
 */
export async function listBatchRoster(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<BatchRosterRow[]> {
  assertCan(context, "academics.read");
  assertCan(context, "students.read");
  const id = idSchema.safeParse(batchId);
  if (!id.success) throw new CoachingNotFoundError("batch");
  const [batch] = await db
    .select({ id: b.id })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)))
    .where(
      and(
        eq(b.tenantId, context.tenantId),
        eq(b.id, id.data),
        branchVisibility(context, c.branchId),
      ),
    );
  if (!batch) throw new CoachingNotFoundError("batch");
  const s = schema.students;
  return db
    .select({
      assignmentId: a.id,
      enrollmentId: e.id,
      studentId: s.id,
      studentName: s.fullName,
      admissionNumber: s.admissionNumber,
      enrollmentStatus: e.status,
      assignedAt: a.startedAt,
    })
    .from(a)
    .innerJoin(e, and(eq(e.tenantId, a.tenantId), eq(e.id, a.enrollmentId)))
    .innerJoin(s, and(eq(s.tenantId, e.tenantId), eq(s.id, e.studentId)))
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        eq(a.batchId, batch.id),
        isNull(a.endedAt),
      ),
    )
    .orderBy(asc(s.fullName), asc(a.id));
}
