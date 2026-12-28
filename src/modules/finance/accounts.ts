import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  writeAuditLog,
  writeAuditLogs,
  type AuditEntry,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { FinanceNotFoundError } from "./errors";
import { idSchema } from "./validators";

/**
 * Fee accounts (Phase 15B, README §10.2, ADR-0017): exactly one per enrollment, never shared between enrollments.
 *
 * - `openFeeAccount` runs INSIDE the enrollment-activation transaction (students/enrollments.ts), so an enrollment
 *   never exists without its account and a failure rolls both back. It is idempotent.
 * - `ensureFeeAccount` repairs one enrollment from a screen or script (`fees.manage`, branch-scoped).
 * - `openMissingFeeAccounts` repairs every active enrollment of one institute that has none, for the monthly bills.
 * - `backfillFeeAccounts` is the same SQL migration 0017 ran, for scripts and tests. It is idempotent.
 * - Reading needs `fees.read` and shows the person's branches only. Nothing here logs; balances arrive in Phase 16.
 */
const fa = schema.feeAccounts;
const e = schema.studentEnrollments;

export type FeeAccountView = {
  id: string;
  enrollmentId: string;
  branchId: string;
  currency: string;
  openedAt: Date;
};

/** Opens the enrollment's account if it has none. The enrollment's pair and branch come from the caller's row. */
export async function openFeeAccount(
  tx: DbTransaction,
  context: AccessContext,
  enrollment: { id: string; branchProgramId: string; branchId: string },
): Promise<{ id: string; opened: boolean }> {
  const [created] = await tx
    .insert(fa)
    .values({
      tenantId: context.tenantId,
      enrollmentId: enrollment.id,
      branchProgramId: enrollment.branchProgramId,
      branchId: enrollment.branchId,
    })
    .onConflictDoNothing({ target: [fa.tenantId, fa.enrollmentId] })
    .returning({ id: fa.id });
  if (created) {
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_account.opened",
      resourceType: "fee_account",
      resourceId: created.id,
      newValues: { enrollmentId: enrollment.id },
    });
    return { id: created.id, opened: true };
  }
  const [existing] = await tx
    .select({ id: fa.id })
    .from(fa)
    .where(
      and(
        eq(fa.tenantId, context.tenantId),
        eq(fa.enrollmentId, enrollment.id),
      ),
    );
  return { id: existing!.id, opened: false };
}

/** Opens the accounts of many NEW enrollments, for the student import (Phase 104). Same transaction, same audit rows. */
export async function openFeeAccounts(
  tx: DbTransaction,
  context: AccessContext,
  enrollments: { id: string; branchProgramId: string; branchId: string }[],
): Promise<void> {
  for (let i = 0; i < enrollments.length; i += 500) {
    const created = await tx
      .insert(fa)
      .values(
        enrollments.slice(i, i + 500).map((enrollment) => ({
          tenantId: context.tenantId,
          enrollmentId: enrollment.id,
          branchProgramId: enrollment.branchProgramId,
          branchId: enrollment.branchId,
        })),
      )
      .returning({ id: fa.id, enrollmentId: fa.enrollmentId });
    await writeAuditLogs(
      tx,
      created.map((row) => ({
        ...auditBase(context),
        action: "fee_account.opened",
        resourceType: "fee_account",
        resourceId: row.id,
        newValues: { enrollmentId: row.enrollmentId },
      })),
    );
  }
}

/** Makes sure one enrollment has its account. For repair: activation already opens it. */
export async function ensureFeeAccount(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<{ id: string; opened: boolean }> {
  assertCan(context, "fees.manage");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) throw new FinanceNotFoundError("fee account");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: e.id,
        branchProgramId: e.branchProgramId,
        branchId: e.branchId,
      })
      .from(e)
      .where(and(eq(e.tenantId, context.tenantId), eq(e.id, id.data)))
      .for("share");
    if (!row || !canAccessBranch(context, row.branchId)) {
      throw new FinanceNotFoundError("fee account");
    }
    return openFeeAccount(tx, context, row);
  });
}

/**
 * Opens the account of every ACTIVE enrollment that has none, in one institute, with an activity-log entry each (Phase
 * 110). Such enrollments were written by something other than this app. `branches` limits it to a person's branches. The
 * caller has checked `fees.manage`, or is the automatic billing run. Idempotent; returns how many it opened.
 */
export async function openMissingFeeAccounts(
  tx: DbTransaction,
  tenantId: string,
  audit: Pick<AuditEntry, "actorUserId" | "source" | "requestId">,
  branches?: SQL,
): Promise<number> {
  const missing = await tx
    .select({
      enrollmentId: e.id,
      branchProgramId: e.branchProgramId,
      branchId: e.branchId,
      openedAt: e.activatedAt,
    })
    .from(e)
    .leftJoin(fa, and(eq(fa.tenantId, e.tenantId), eq(fa.enrollmentId, e.id)))
    .where(
      and(
        eq(e.tenantId, tenantId),
        eq(e.status, "active"),
        isNull(fa.id),
        branches,
      ),
    )
    .orderBy(asc(e.id));
  let opened = 0;
  for (let i = 0; i < missing.length; i += 500) {
    const created = await tx
      .insert(fa)
      .values(missing.slice(i, i + 500).map((row) => ({ tenantId, ...row })))
      .onConflictDoNothing({ target: [fa.tenantId, fa.enrollmentId] })
      .returning({ id: fa.id, enrollmentId: fa.enrollmentId });
    await writeAuditLogs(
      tx,
      created.map((row) => ({
        ...audit,
        tenantId,
        action: "fee_account.opened",
        resourceType: "fee_account",
        resourceId: row.id,
        newValues: { enrollmentId: row.enrollmentId, repair: true },
      })),
    );
    opened += created.length;
  }
  return opened;
}

/**
 * Opens an account for every enrollment that has none, in every institute. The same statement migration 0017 ran.
 * Idempotent; returns how many accounts it opened. For scripts and tests only: it checks no permission.
 */
export async function backfillFeeAccounts(db: DbExecutor): Promise<number> {
  const result = await db.execute(sql`
    INSERT INTO fee_accounts (tenant_id, enrollment_id, branch_program_id, branch_id, opened_at)
    SELECT e.tenant_id, e.id, e.branch_program_id, e.branch_id, e.activated_at
    FROM student_enrollments e
    ON CONFLICT ON CONSTRAINT fee_accounts_enrollment_key DO NOTHING`);
  return result.rowCount ?? 0;
}

/** The fee accounts of one student's enrollments, in the person's branches, keyed by enrollment id. */
export async function listFeeAccountsForStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<Map<string, FeeAccountView>> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success) return new Map();
  const rows = await db
    .select({
      id: fa.id,
      enrollmentId: fa.enrollmentId,
      branchId: fa.branchId,
      currency: fa.currency,
      openedAt: fa.openedAt,
    })
    .from(fa)
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .where(
      and(
        eq(fa.tenantId, context.tenantId),
        eq(e.studentId, id.data),
        branchVisibility(context, fa.branchId),
      ),
    )
    .orderBy(asc(fa.openedAt));
  return new Map(rows.map((row) => [row.enrollmentId, row]));
}

export type FeeAccountSummary = FeeAccountView & {
  branchProgramId: string;
  branchName: string;
  programName: string;
  enrollmentStatus: string;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
};

/** One fee account with who and what it is for, in the person's branches; null otherwise (16B account screen). */
export async function getFeeAccount(
  db: Database,
  context: AccessContext,
  feeAccountId: string,
): Promise<FeeAccountSummary | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(feeAccountId);
  if (!id.success) return null;
  const st = schema.students;
  const br = schema.branches;
  const bp = schema.branchPrograms;
  const pr = schema.programs;
  const [row] = await db
    .select({
      id: fa.id,
      enrollmentId: fa.enrollmentId,
      branchId: fa.branchId,
      branchProgramId: fa.branchProgramId,
      currency: fa.currency,
      openedAt: fa.openedAt,
      branchName: br.name,
      programName: pr.name,
      enrollmentStatus: e.status,
      studentId: st.id,
      studentName: st.fullName,
      admissionNumber: st.admissionNumber,
    })
    .from(fa)
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .innerJoin(st, and(eq(st.tenantId, e.tenantId), eq(st.id, e.studentId)))
    .innerJoin(br, and(eq(br.tenantId, fa.tenantId), eq(br.id, fa.branchId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .where(
      and(
        eq(fa.tenantId, context.tenantId),
        eq(fa.id, id.data),
        branchVisibility(context, fa.branchId),
      ),
    );
  return row ?? null;
}
