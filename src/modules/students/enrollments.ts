import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { openFeeAccount, openFeeAccounts } from "@/modules/finance/accounts";
import type { EnrollmentStatus } from "@/lib/db/schema/applications";
import {
  assertSeatFree,
  lockBatchesInOrder,
  openBatchIdsOf,
} from "@/modules/academics-coaching/seats";
import {
  writeAuditLog,
  writeAuditLogs,
  type DbTransaction,
} from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ENROLLMENT_TRANSITIONS } from "./constants";
import {
  EnrollmentNotFoundError,
  InvalidEnrollmentChangeError,
  StudentNotFoundError,
} from "./errors";
import { studentVisibility } from "./shared";
import { idSchema, revokeReasonSchema } from "./validators";
import { z } from "zod";

/**
 * Enrollments: one student in one branch-program pair (Phase 11, ADR-0010, README §7.2).
 *
 * A student may hold several, independently. A school enrollment and a coaching enrollment are two rows with two ids,
 * so later phases can give each its own fee ledger and attendance. This module never merges, copies or compares them.
 *
 * Reading needs `students.read`; changing status needs `enrollments.manage`. Someone limited to some branches sees
 * and changes only enrollments in those branches. An enrollment of another institute, one that does not exist, or
 * one outside the person's branches all give the same "not found". Every change is written to `enrollment_history`
 * (append-only) and to the activity log in the same transaction, with ids and statuses only.
 */
export type EnrollmentView = {
  id: string;
  studentId: string;
  branchId: string;
  branchName: string;
  branchProgramId: string;
  programName: string;
  /** How the program organises its students. Only a school program has classes and sections (Phase 12B). */
  academicModel: "school" | "coaching";
  applicationId: string | null;
  status: EnrollmentStatus;
  activatedAt: Date;
  /** Shown to the student's verified guardians in the parent portal (Phase 19A.2). */
  visibleToGuardians: boolean;
  /** What this person may do next: the statuses the current one can move to. Empty without `enrollments.manage`. */
  nextStatuses: EnrollmentStatus[];
};

export type EnrollmentHistoryView = {
  id: string;
  fromStatus: EnrollmentStatus | null;
  toStatus: EnrollmentStatus;
  reason: string | null;
  createdAt: Date;
};

const e = schema.studentEnrollments;

function scopeFilter(context: AccessContext): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  const ids = [...scope.branchIds];
  return ids.length === 0 ? sql`false` : inArray(e.branchId, ids);
}

const columns = {
  id: e.id,
  studentId: e.studentId,
  branchId: e.branchId,
  branchName: schema.branches.name,
  branchProgramId: e.branchProgramId,
  programName: schema.programs.name,
  academicModel: schema.programs.academicModel,
  applicationId: e.applicationId,
  status: e.status,
  activatedAt: e.activatedAt,
  visibleToGuardians: e.visibleToGuardians,
};

function joined(db: Database) {
  return db
    .select(columns)
    .from(e)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, e.tenantId),
        eq(schema.branches.id, e.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, e.tenantId),
        eq(schema.branchPrograms.id, e.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, e.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    );
}

export function nextStatusesOf(status: string): EnrollmentStatus[] {
  const options = (
    ENROLLMENT_TRANSITIONS as Record<string, readonly EnrollmentStatus[]>
  )[status];
  return options ? [...options] : [];
}

/** A student's enrollments, oldest first, limited to the branches this person works in. Needs `students.read`. */
export async function listEnrollmentsForStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<EnrollmentView[]> {
  assertCan(context, "students.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success) throw new StudentNotFoundError();
  const [visible] = await db
    .select({ id: schema.students.id })
    .from(schema.students)
    .where(
      and(
        eq(schema.students.tenantId, context.tenantId),
        eq(schema.students.id, id.data),
        studentVisibility(context) ?? undefined,
      ),
    );
  if (!visible) throw new StudentNotFoundError();
  const canManage = context.permissions.has("enrollments.manage");
  const rows = await joined(db)
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        eq(e.studentId, id.data),
        scopeFilter(context),
      ),
    )
    .orderBy(asc(e.activatedAt), asc(e.id));
  return rows.map((row) => ({
    ...row,
    status: row.status as EnrollmentStatus,
    academicModel: row.academicModel as "school" | "coaching",
    nextStatuses: canManage ? nextStatusesOf(row.status) : [],
  }));
}

/** The status changes of one enrollment, oldest first. Needs `students.read` and the enrollment's branch. */
export async function listEnrollmentHistory(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<EnrollmentHistoryView[]> {
  assertCan(context, "students.read");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new EnrollmentNotFoundError();
  const [enrollment] = await db
    .select({ id: e.id })
    .from(e)
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        eq(e.id, id.data),
        scopeFilter(context),
      ),
    );
  if (!enrollment) throw new EnrollmentNotFoundError();
  const h = schema.enrollmentHistory;
  const rows = await db
    .select({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      reason: h.reason,
      createdAt: h.createdAt,
    })
    .from(h)
    .where(
      and(eq(h.tenantId, context.tenantId), eq(h.enrollmentId, enrollment.id)),
    )
    .orderBy(asc(h.createdAt), desc(h.id));
  return rows.map((row) => ({
    ...row,
    fromStatus: row.fromStatus as EnrollmentStatus | null,
    toStatus: row.toStatus as EnrollmentStatus,
  }));
}

const statusSchema = z.enum(["active", "withdrawn", "completed"], {
  error: "Choose a status.",
});

/** Withdraw, complete or reopen an enrollment, with a short reason. Needs `enrollments.manage` and the branch. */
export async function setEnrollmentStatus(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
  status: string,
  reason: string,
): Promise<{ changed: boolean }> {
  assertCan(context, "enrollments.manage");
  const next = statusSchema.parse(status);
  const why = revokeReasonSchema.parse(reason);
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new EnrollmentNotFoundError();
  return db.transaction(async (tx) => {
    // Reopening takes seats back. Seat-changing writes lock the batch first and the enrollment second
    // (assignments.ts), so a reopen locks its batches first too. The other order can deadlock.
    const reopening = next === "active";
    const locked = reopening
      ? await lockBatchesInOrder(
          tx,
          context.tenantId,
          await openBatchIdsOf(tx, context.tenantId, id.data),
        )
      : [];
    const [before] = await tx
      .select({ id: e.id, branchId: e.branchId, status: e.status })
      .from(e)
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, id.data)))
      .for("update");
    if (!before || !canAccessBranch(context, before.branchId)) {
      throw new EnrollmentNotFoundError();
    }
    if (before.status === next) return { changed: false };
    if (!nextStatusesOf(before.status).includes(next)) {
      throw new InvalidEnrollmentChangeError();
    }
    if (reopening) {
      await assertSeatsForReopen(tx, context.tenantId, before.id, locked);
    }
    await tx.update(e).set({ status: next }).where(eq(e.id, before.id));
    await recordEnrollmentChange(tx, context, {
      enrollmentId: before.id,
      from: before.status as EnrollmentStatus,
      to: next,
      reason: why,
      action: "enrollment.status_changed",
    });
    return { changed: true };
  });
}

/**
 * Shows or hides an enrollment from the student's verified guardians in the parent portal (Phase 19A.2,
 * ADR-0025). Needs `enrollments.manage` and the enrollment's branch. Audited.
 */
export async function setEnrollmentGuardianVisibility(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
  visible: boolean,
): Promise<{ changed: boolean }> {
  assertCan(context, "enrollments.manage");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new EnrollmentNotFoundError();
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        id: e.id,
        branchId: e.branchId,
        visible: e.visibleToGuardians,
      })
      .from(e)
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, id.data)))
      .for("update");
    if (!before || !canAccessBranch(context, before.branchId)) {
      throw new EnrollmentNotFoundError();
    }
    if (before.visible === visible) return { changed: false };
    await tx
      .update(e)
      .set({ visibleToGuardians: visible })
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, before.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId ?? null,
      action: "enrollment.guardian_visibility_changed",
      resourceType: "student_enrollment",
      resourceId: before.id,
      previousValues: { visibleToGuardians: before.visible },
      newValues: { visibleToGuardians: visible },
    });
    return { changed: true };
  });
}

/**
 * Inserts an ACTIVE enrollment, its first history row and its fee account. Used by admissions activation, which has already checked
 * the person's permission and branch scope and holds the application row locked. There is no uniqueness on
 * (student, pair): a student can hold any number of enrollments.
 */
export async function insertActiveEnrollment(
  tx: DbTransaction,
  context: AccessContext,
  input: {
    studentId: string;
    branchProgramId: string;
    branchId: string;
    applicationId: string | null;
  },
): Promise<{ id: string }> {
  const [created] = await tx
    .insert(e)
    .values({
      tenantId: context.tenantId,
      studentId: input.studentId,
      branchProgramId: input.branchProgramId,
      branchId: input.branchId,
      applicationId: input.applicationId,
      status: "active",
      activatedByUserId: context.userId,
    })
    .returning({ id: e.id });
  await recordEnrollmentChange(tx, context, {
    enrollmentId: created!.id,
    from: null,
    to: "active",
    reason: null,
    action: "enrollment.activated",
  });
  // Every enrollment has its own fee account from the moment it exists (Phase 15B, ADR-0017). Same transaction: if
  // opening the account fails, the enrollment is rolled back too.
  await openFeeAccount(tx, context, {
    id: created!.id,
    branchProgramId: input.branchProgramId,
    branchId: input.branchId,
  });
  return { id: created!.id };
}

/**
 * The same for many students at once: the student import (Phase 104, ADR-0104), which has checked permission and scope.
 * The caller chooses the ids, so that it can place the students in the same transaction.
 */
export async function insertActiveEnrollments(
  tx: DbTransaction,
  context: AccessContext,
  rows: {
    id: string;
    studentId: string;
    branchProgramId: string;
    branchId: string;
  }[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    await tx.insert(e).values(
      part.map((row) => ({
        ...row,
        tenantId: context.tenantId,
        status: "active",
        activatedByUserId: context.userId,
      })),
    );
    await tx.insert(schema.enrollmentHistory).values(
      part.map((row) => ({
        tenantId: context.tenantId,
        enrollmentId: row.id,
        toStatus: "active",
        changedByUserId: context.userId,
      })),
    );
  }
  await writeAuditLogs(
    tx,
    rows.map((row) => ({
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app" as const,
      action: "enrollment.activated",
      resourceType: "student_enrollment",
      resourceId: row.id,
      newValues: { status: "active" },
      requestId: context.requestId ?? null,
    })),
  );
  await openFeeAccounts(tx, context, rows);
}

/**
 * Reopening takes a seat again in every batch the enrollment is still assigned to (seat rule, Phase 13B.2). The
 * enrollment is locked and still not active, so it is not yet counted in its own batches. The first read ran before
 * the enrollment lock, so re-read now: a batch whose assignment has since ended is skipped, and one added since
 * (only possible if the enrollment was active at the first read) is locked here.
 */
async function assertSeatsForReopen(
  tx: DbTransaction,
  tenantId: string,
  enrollmentId: string,
  locked: { id: string; capacity: number | null }[],
): Promise<void> {
  const open = new Set(await openBatchIdsOf(tx, tenantId, enrollmentId));
  const have = new Set(locked.map((batch) => batch.id));
  const extra = [...open].filter((batchId) => !have.has(batchId));
  const all = [...locked, ...(await lockBatchesInOrder(tx, tenantId, extra))];
  for (const batch of all) {
    if (open.has(batch.id)) await assertSeatFree(tx, tenantId, batch);
  }
}

async function recordEnrollmentChange(
  tx: DbTransaction,
  context: AccessContext,
  change: {
    enrollmentId: string;
    from: EnrollmentStatus | null;
    to: EnrollmentStatus;
    reason: string | null;
    action: string;
  },
): Promise<void> {
  await tx.insert(schema.enrollmentHistory).values({
    tenantId: context.tenantId,
    enrollmentId: change.enrollmentId,
    fromStatus: change.from,
    toStatus: change.to,
    changedByUserId: context.userId,
    reason: change.reason,
  });
  await writeAuditLog(tx, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: change.action,
    resourceType: "student_enrollment",
    resourceId: change.enrollmentId,
    previousValues: change.from ? { status: change.from } : null,
    newValues: { status: change.to },
    reason: change.reason,
    requestId: context.requestId ?? null,
  });
}
