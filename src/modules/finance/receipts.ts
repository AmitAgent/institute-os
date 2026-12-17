import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { FinanceNotFoundError } from "./errors";
import { liveAllocationSql, reversedPaymentSql } from "./ledger";
import type { PaymentMethod } from "@/lib/db/schema/finance";
import { idSchema } from "./validators";

/**
 * Receipts (Phase 18A.1, README §10.6, ADR-0021).
 *
 * Every payment gets exactly one receipt, issued inside the payment's own transaction (`recordPayment`), and every
 * allocation gets its receipt line inside the allocation's transaction. The database backs both: unique (institute,
 * payment) and (institute, allocation) keys, and deferred triggers that refuse to commit a payment without its receipt
 * or an allocation without its line. Numbers are RCPT-000001 per institute from a counter row taken in the same
 * transaction, so parallel payments get different numbers and a rollback uses none up. A receipt is void exactly when
 * its payment is reversed; it is never changed or deleted and its number is never reused.
 */
const rc = schema.receipts;
const line = schema.receiptLines;
const pay = schema.payments;
const alloc = schema.paymentAllocations;

const RECEIPT_PREFIX = "RCPT-";
const RECEIPT_DIGITS = 6;

export function formatReceiptNumber(sequence: number): string {
  return `${RECEIPT_PREFIX}${String(sequence).padStart(RECEIPT_DIGITS, "0")}`;
}

async function takeReceiptNumber(
  tx: DbTransaction,
  tenantId: string,
): Promise<string> {
  const counters = schema.receiptCounters;
  const [row] = await tx
    .insert(counters)
    .values({ tenantId, lastNumber: 1 })
    .onConflictDoUpdate({
      target: counters.tenantId,
      set: { lastNumber: sql`${counters.lastNumber} + 1` },
    })
    .returning({ sequence: counters.lastNumber });
  return formatReceiptNumber(row!.sequence);
}

/**
 * Issues the payment's receipt. The caller has just created the payment, or holds its row lock, so no other
 * transaction can be issuing one for it at the same time. Returns the existing receipt if there is one.
 */
export async function issueReceiptTx(
  tx: DbTransaction,
  context: AccessContext,
  payment: {
    id: string;
    branchId: string;
    amountPaise: number;
    /** Phase 42: the account's balance right after the payment; null when not known (a repaired receipt). */
    balanceAfterPaise?: number | null;
  },
): Promise<{ id: string; receiptNumber: string; issued: boolean }> {
  const [existing] = await tx
    .select({ id: rc.id, receiptNumber: rc.receiptNumber })
    .from(rc)
    .where(
      and(eq(rc.tenantId, context.tenantId), eq(rc.paymentId, payment.id)),
    );
  if (existing) return { ...existing, issued: false };
  const receiptNumber = await takeReceiptNumber(tx, context.tenantId);
  const [created] = await tx
    .insert(rc)
    .values({
      tenantId: context.tenantId,
      paymentId: payment.id,
      branchId: payment.branchId,
      receiptNumber,
      amountPaise: payment.amountPaise,
      balanceAfterPaise: payment.balanceAfterPaise ?? null,
      issuedByUserId: context.userId,
    })
    .returning({ id: rc.id });
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "receipt.issued",
    resourceType: "payment",
    resourceId: payment.id,
    newValues: { receiptId: created!.id, receiptNumber },
  });
  return { id: created!.id, receiptNumber, issued: true };
}

/** Adds the receipt lines for allocations just made, in their transaction. */
export async function addReceiptLinesTx(
  tx: DbTransaction,
  context: AccessContext,
  payment: { id: string; branchId: string; amountPaise: number },
  allocations: { id: string; amountPaise: number }[],
): Promise<void> {
  if (allocations.length === 0) return;
  const receipt = await issueReceiptTx(tx, context, payment);
  await tx.insert(line).values(
    allocations.map((a) => ({
      tenantId: context.tenantId,
      receiptId: receipt.id,
      paymentId: payment.id,
      allocationId: a.id,
      amountPaise: a.amountPaise,
    })),
  );
}

/**
 * Makes sure a payment has its receipt and a line for each allocation. Every path that creates payments and
 * allocations already does this; it is for repair and scripts. Needs `fees.collect` and the payment's branch.
 */
export async function ensureReceipt(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<{ status: "issued" | "existing"; receiptNumber: string }> {
  assertCan(context, "fees.collect");
  const id = idSchema.safeParse(paymentId);
  if (!id.success) throw new FinanceNotFoundError("payment");
  return db.transaction(async (tx) => {
    const [payment] = await tx
      .select({
        id: pay.id,
        branchId: pay.branchId,
        amountPaise: pay.amountPaise,
      })
      .from(pay)
      .where(and(eq(pay.tenantId, context.tenantId), eq(pay.id, id.data)))
      .for("update");
    if (!payment || !canAccessBranch(context, payment.branchId)) {
      throw new FinanceNotFoundError("payment");
    }
    const receipt = await issueReceiptTx(tx, context, payment);
    const missing = await tx
      .select({ id: alloc.id, amountPaise: alloc.amountPaise })
      .from(alloc)
      .where(
        and(
          eq(alloc.tenantId, context.tenantId),
          eq(alloc.paymentId, payment.id),
          sql`not exists (select 1 from ${line} where ${line.tenantId} = ${alloc.tenantId} and ${line.allocationId} = ${alloc.id})`,
        ),
      );
    if (missing.length > 0) {
      await tx.insert(line).values(
        missing.map((a) => ({
          tenantId: context.tenantId,
          receiptId: receipt.id,
          paymentId: payment.id,
          allocationId: a.id,
          amountPaise: a.amountPaise,
        })),
      );
    }
    return {
      status: receipt.issued ? ("issued" as const) : ("existing" as const),
      receiptNumber: receipt.receiptNumber,
    };
  });
}

export type ReceiptView = {
  id: string;
  receiptNumber: string;
  paymentId: string;
  /** "void" exactly when the payment was reversed. */
  status: "issued" | "void";
  issuedAt: Date;
  amountPaise: number;
  /** What the account owed right after this payment (Phase 42); null on older receipts, which print without it. */
  balanceAfterPaise: number | null;
  method: PaymentMethod;
  reference: string | null;
  receivedOn: string;
  collectedByName: string;
  studentName: string;
  admissionNumber: string | null;
  branchName: string;
  programName: string;
  lines: {
    allocationId: string;
    invoiceNumber: string;
    period: string;
    programName: string;
    amountPaise: number;
    /** The allocation was reversed after the receipt was issued. */
    reversed: boolean;
  }[];
};

/** A receipt, by its id or its payment's id, in the person's branches; null otherwise. Built only from stored rows. */
export async function getReceipt(
  db: Database,
  context: AccessContext,
  by: { receiptId: string } | { paymentId: string },
): Promise<ReceiptView | null> {
  assertCan(context, "fees.read");
  return loadReceipt(
    db,
    context.tenantId,
    by,
    branchVisibility(context, rc.branchId),
  );
}

/**
 * The receipt of a payment, for the parent portal (Phase 19B), with NO permission or branch check of its own. Only
 * `src/modules/parent-portal` may call it, and only after it has proved the payment belongs to a child the signed-in
 * guardian may see with fees (a unit test enforces who calls it).
 */
export function loadReceiptAfterAccessCheck(
  db: Database,
  tenantId: string,
  paymentId: string,
): Promise<ReceiptView | null> {
  return loadReceipt(db, tenantId, { paymentId }, undefined);
}

async function loadReceipt(
  db: Database,
  tenantId: string,
  by: { receiptId: string } | { paymentId: string },
  branchFilter: SQL | undefined,
): Promise<ReceiptView | null> {
  const raw = "receiptId" in by ? by.receiptId : by.paymentId;
  const id = idSchema.safeParse(raw);
  if (!id.success) return null;
  const fa = schema.feeAccounts;
  const st = schema.students;
  const br = schema.branches;
  const bp = schema.branchPrograms;
  const pr = schema.programs;
  const collector = alias(schema.users, "collector");
  const [row] = await db
    .select({
      id: rc.id,
      receiptNumber: rc.receiptNumber,
      paymentId: rc.paymentId,
      issuedAt: rc.createdAt,
      amountPaise: rc.amountPaise,
      balanceAfterPaise: rc.balanceAfterPaise,
      void: sql<boolean>`${reversedPaymentSql(pay.tenantId, pay.id)}`,
      method: pay.method,
      reference: pay.reference,
      receivedOn: pay.receivedOn,
      collectedByName: collector.name,
      studentName: st.fullName,
      admissionNumber: st.admissionNumber,
      branchName: br.name,
      programName: pr.name,
    })
    .from(rc)
    .innerJoin(
      pay,
      and(eq(pay.tenantId, rc.tenantId), eq(pay.id, rc.paymentId)),
    )
    .innerJoin(
      fa,
      and(eq(fa.tenantId, pay.tenantId), eq(fa.id, pay.feeAccountId)),
    )
    .innerJoin(st, and(eq(st.tenantId, pay.tenantId), eq(st.id, pay.studentId)))
    .innerJoin(br, and(eq(br.tenantId, rc.tenantId), eq(br.id, rc.branchId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .innerJoin(collector, eq(collector.id, pay.collectedByUserId))
    .where(
      and(
        eq(rc.tenantId, tenantId),
        "receiptId" in by ? eq(rc.id, id.data) : eq(rc.paymentId, id.data),
        branchFilter,
      ),
    );
  if (!row) return null;

  const inv = schema.feeInvoices;
  const lineFa = alias(schema.feeAccounts, "line_account");
  const lineBp = alias(schema.branchPrograms, "line_pair");
  const linePr = alias(schema.programs, "line_program");
  const lines = await db
    .select({
      allocationId: line.allocationId,
      invoiceNumber: inv.invoiceNumber,
      periodMonth: inv.periodMonth,
      programName: linePr.name,
      amountPaise: line.amountPaise,
      live: sql<boolean>`${liveAllocationSql()}`,
    })
    .from(line)
    .innerJoin(
      alloc,
      and(eq(alloc.tenantId, line.tenantId), eq(alloc.id, line.allocationId)),
    )
    .innerJoin(
      inv,
      and(eq(inv.tenantId, alloc.tenantId), eq(inv.id, alloc.invoiceId)),
    )
    .innerJoin(
      lineFa,
      and(eq(lineFa.tenantId, inv.tenantId), eq(lineFa.id, inv.feeAccountId)),
    )
    .innerJoin(
      lineBp,
      and(
        eq(lineBp.tenantId, lineFa.tenantId),
        eq(lineBp.id, lineFa.branchProgramId),
      ),
    )
    .innerJoin(
      linePr,
      and(
        eq(linePr.tenantId, lineBp.tenantId),
        eq(linePr.id, lineBp.programId),
      ),
    )
    .where(and(eq(line.tenantId, tenantId), eq(line.receiptId, row.id)))
    .orderBy(asc(inv.periodMonth), asc(inv.invoiceNumber));

  const { void: isVoid, ...rest } = row;
  return {
    ...rest,
    method: row.method as PaymentMethod,
    status: isVoid ? "void" : "issued",
    lines: lines.map((l) => ({
      allocationId: l.allocationId,
      invoiceNumber: l.invoiceNumber,
      period: l.periodMonth.slice(0, 7),
      programName: l.programName,
      amountPaise: l.amountPaise,
      reversed: !l.live,
    })),
  };
}
