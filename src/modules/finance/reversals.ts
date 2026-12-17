import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  constraintOf,
  FinanceNotFoundError,
  PaymentHasRefundsError,
} from "./errors";
import { liveAllocationSql } from "./ledger";
import { addPaise } from "./money";
import { idSchema } from "./validators";

/**
 * Reversals (Phase 17B.1, README §10.7, §48 rules 11-12, ADR-0020). A mistake in money is undone by adding a row, never
 * by changing or deleting one. Both need `fees.manage` (collectors cannot undo their own entries) and a reason, and
 * both are audited. Reversing twice changes nothing.
 *
 * - `reversePayment` reverses the payment and every live allocation of it in one transaction, so the invoices it paid
 *   owe again and nothing of it is left to allocate. The payment row is locked first, as allocation does, so a reversal
 *   and an allocation of the same payment can never both win.
 * - `reversePaymentAllocation` reverses one allocation, to move money to another invoice: the invoice owes again and
 *   the amount is back on the payment as an advance.
 */
const pay = schema.payments;
const alloc = schema.paymentAllocations;
const payReversals = schema.paymentReversals;
const allocReversals = schema.paymentAllocationReversals;

const reasonSchema = z
  .string()
  .trim()
  .min(3, "Give a reason of at least 3 characters.")
  .max(500, "Use at most 500 characters.");

export type ReversalResult = {
  status: "reversed" | "already_reversed";
  /** Allocations reversed by this call. */
  allocationsReversed: number;
};

export async function reversePayment(
  db: Database,
  context: AccessContext,
  input: { paymentId: string; reason: string },
): Promise<ReversalResult> {
  assertCan(context, "fees.manage");
  const id = idSchema.safeParse(input.paymentId);
  if (!id.success) throw new FinanceNotFoundError("payment");
  const reason = reasonSchema.parse(input.reason);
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
    const [already] = await tx
      .select({ id: payReversals.id })
      .from(payReversals)
      .where(
        and(
          eq(payReversals.tenantId, context.tenantId),
          eq(payReversals.paymentId, payment.id),
        ),
      );
    if (already) {
      return { status: "already_reversed" as const, allocationsReversed: 0 };
    }
    const [created] = await tx
      .insert(payReversals)
      .values({
        tenantId: context.tenantId,
        paymentId: payment.id,
        reason,
        reversedByUserId: context.userId,
      })
      .returning({ id: payReversals.id })
      .catch((error: unknown) => {
        if (constraintOf(error) === "payment_reversals_unrefunded")
          throw new PaymentHasRefundsError();
        throw error;
      });
    const live = await tx
      .select({ id: alloc.id, amountPaise: alloc.amountPaise })
      .from(alloc)
      .where(
        and(
          eq(alloc.tenantId, context.tenantId),
          eq(alloc.paymentId, payment.id),
          liveAllocationSql(),
        ),
      );
    if (live.length > 0) {
      await tx.insert(allocReversals).values(
        live.map((row) => ({
          tenantId: context.tenantId,
          allocationId: row.id,
          paymentId: payment.id,
          paymentReversalId: created!.id,
          reason,
          reversedByUserId: context.userId,
        })),
      );
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "payment.reversed",
      resourceType: "payment",
      resourceId: payment.id,
      newValues: {
        reason,
        amountPaise: payment.amountPaise,
        allocationsReversed: live.length,
        unallocatedPaise: live.reduce(
          (sum, row) => addPaise(sum, row.amountPaise),
          0,
        ),
      },
    });
    return { status: "reversed" as const, allocationsReversed: live.length };
  });
}

export async function reversePaymentAllocation(
  db: Database,
  context: AccessContext,
  input: { allocationId: string; reason: string },
): Promise<ReversalResult> {
  assertCan(context, "fees.manage");
  const id = idSchema.safeParse(input.allocationId);
  if (!id.success) throw new FinanceNotFoundError("allocation");
  const reason = reasonSchema.parse(input.reason);
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ paymentId: alloc.paymentId })
      .from(alloc)
      .where(and(eq(alloc.tenantId, context.tenantId), eq(alloc.id, id.data)));
    if (!found) throw new FinanceNotFoundError("allocation");
    // The payment first, as allocation and payment reversal do.
    const [payment] = await tx
      .select({ id: pay.id, branchId: pay.branchId })
      .from(pay)
      .where(
        and(eq(pay.tenantId, context.tenantId), eq(pay.id, found.paymentId)),
      )
      .for("update");
    const inv = schema.feeInvoices;
    const [row] = await tx
      .select({
        id: alloc.id,
        amountPaise: alloc.amountPaise,
        invoiceId: alloc.invoiceId,
        invoiceBranchId: inv.branchId,
      })
      .from(alloc)
      .innerJoin(
        inv,
        and(eq(inv.tenantId, alloc.tenantId), eq(inv.id, alloc.invoiceId)),
      )
      .where(and(eq(alloc.tenantId, context.tenantId), eq(alloc.id, id.data)));
    if (
      !payment ||
      !row ||
      !canAccessBranch(context, payment.branchId) ||
      !canAccessBranch(context, row.invoiceBranchId)
    ) {
      throw new FinanceNotFoundError("allocation");
    }
    const [inserted] = await tx
      .insert(allocReversals)
      .values({
        tenantId: context.tenantId,
        allocationId: row.id,
        paymentId: payment.id,
        reason,
        reversedByUserId: context.userId,
      })
      .onConflictDoNothing({
        target: [allocReversals.tenantId, allocReversals.allocationId],
      })
      .returning({ id: allocReversals.id });
    if (!inserted) {
      return { status: "already_reversed" as const, allocationsReversed: 0 };
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "payment_allocation.reversed",
      resourceType: "payment",
      resourceId: payment.id,
      newValues: {
        allocationId: row.id,
        invoiceId: row.invoiceId,
        amountPaise: row.amountPaise,
        reason,
      },
    });
    return { status: "reversed" as const, allocationsReversed: 1 };
  });
}
