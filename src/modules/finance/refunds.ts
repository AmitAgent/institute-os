import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  ADJUSTMENT_KINDS,
  type AdjustmentKind,
  type RefundStatus,
} from "@/lib/db/schema/money-out";
import { REFUND_METHODS, type RefundMethod } from "@/lib/db/schema/finance";
import { writeAuditLog } from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  AccessDeniedError,
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { constraintOf, FinanceNotFoundError } from "./errors";
import { todayInInstitute } from "./invoices";
import { queueGatewayRefundTx } from "./online";
import { amountSchema, idSchema } from "./validators";

/**
 * Refunds and adjustments (Phase 42, ADR-0050). Both are new rows; nothing financial is changed or deleted.
 *
 * - A refund pays money back from the part of a payment not applied to invoices. One member with `fees.refund`
 *   requests it; ANOTHER with `fees.refund_approve` approves or rejects it (the database refuses the requester as
 *   decider). While requested it already holds its amount, so the payment cannot be allocated past it.
 * - An adjustment (`fees.adjust`) lowers what one invoice asks for: a write-off or a correction, never more than it
 *   still owes. It is undone only by recording its reversal, with a reason.
 */
const ref = schema.feeRefunds;
const adj = schema.feeAdjustments;
const pay = schema.payments;
const inv = schema.feeInvoices;

export class MoneyOutError extends Error {
  constructor(
    readonly reason:
      | "over_payment"
      | "over_invoice"
      | "payment_reversed"
      | "invoice_cancelled"
      | "state"
      | "self_decision"
      | "not_online",
  ) {
    super(
      {
        over_payment:
          "A refund can only come from the part of the payment not applied to invoices. Reverse an allocation first if needed.",
        over_invoice:
          "An adjustment cannot be more than the invoice still owes.",
        payment_reversed:
          "This payment was reversed, so it cannot be refunded.",
        invoice_cancelled:
          "This invoice is cancelled, so it cannot be adjusted.",
        state: "This was already decided.",
        self_decision:
          "Someone other than the person who asked for the refund must decide it.",
        not_online:
          "Only a payment made online can be refunded through the payment gateway.",
      }[reason],
    );
    this.name = "MoneyOutError";
  }
}

const reasonSchema = z
  .string()
  .trim()
  .min(3, "Give a reason of at least 3 characters.")
  .max(500, "Use at most 500 characters.");
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max, `Use at most ${max} characters.`).optional(),
  );
const daySchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a day.")
    .optional(),
);

export const refundSchema = z
  .object({
    paymentId: idSchema,
    amount: amountSchema,
    method: z.enum(REFUND_METHODS, "Choose how the money is paid back."),
    reference: optionalText(100),
    paidOn: daySchema,
    reason: reasonSchema,
  })
  .superRefine((v, ctx) => {
    // An online refund goes back through the gateway to the payment it came from; its reference is that payment's.
    if (v.method !== "cash" && v.method !== "online" && !v.reference)
      ctx.addIssue({
        code: "custom",
        path: ["reference"],
        message:
          "Enter the UPI, bank or cheque reference, so the refund can be matched to the statement.",
      });
  });
export type RefundInput = z.input<typeof refundSchema>;

/** Requests a refund from one payment's unapplied part. Audited. */
export async function requestRefund(
  db: Database,
  context: AccessContext,
  input: RefundInput,
): Promise<{ id: string }> {
  assertCan(context, "fees.refund");
  const data = refundSchema.parse(input);
  const today = await todayInInstitute(db, context.tenantId);
  const paidOn = data.paidOn ?? today;
  return db.transaction(async (tx) => {
    const [payment] = await tx
      .select({
        id: pay.id,
        feeAccountId: pay.feeAccountId,
        branchId: pay.branchId,
        method: pay.method,
        reference: pay.reference,
      })
      .from(pay)
      .where(
        and(eq(pay.tenantId, context.tenantId), eq(pay.id, data.paymentId)),
      )
      .for("update");
    if (!payment || !canAccessBranch(context, payment.branchId))
      throw new FinanceNotFoundError("payment");
    if (data.method === "online" && payment.method !== "online")
      throw new MoneyOutError("not_online");
    const reference =
      data.method === "online" ? payment.reference : (data.reference ?? null);
    let row: { id: string } | undefined;
    try {
      [row] = await tx
        .insert(ref)
        .values({
          tenantId: context.tenantId,
          paymentId: payment.id,
          feeAccountId: payment.feeAccountId,
          branchId: payment.branchId,
          amountPaise: data.amount,
          method: data.method,
          reference,
          paidOn,
          reason: data.reason,
          requestedByUserId: context.userId,
        })
        .returning({ id: ref.id });
    } catch (error) {
      const c = constraintOf(error);
      if (c === "fee_refunds_within_payment")
        throw new MoneyOutError("over_payment");
      if (c === "fee_refunds_payment_live")
        throw new MoneyOutError("payment_reversed");
      throw error;
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "refund.requested",
      resourceType: "payment",
      resourceId: payment.id,
      newValues: {
        refundId: row!.id,
        amountPaise: data.amount,
        method: data.method,
        paidOn,
      },
      reason: data.reason,
    });
    return { id: row!.id };
  });
}

const noteSchema = z
  .string()
  .trim()
  .max(500, "Use at most 500 characters.")
  .transform((v) => (v === "" ? null : v));

/** Approves or rejects a requested refund: `fees.refund_approve`, and never the requester. Audited. */
export async function decideRefund(
  db: Database,
  context: AccessContext,
  input: { refundId: string; decision: "approve" | "reject"; note?: string },
): Promise<void> {
  assertCan(context, "fees.refund_approve");
  const id = idSchema.safeParse(input.refundId);
  if (!id.success) throw new FinanceNotFoundError("payment");
  const note = noteSchema.parse(input.note ?? "");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(ref)
      .where(and(eq(ref.tenantId, context.tenantId), eq(ref.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId))
      throw new FinanceNotFoundError("payment");
    if (row.status !== "requested") throw new MoneyOutError("state");
    if (row.requestedByUserId === context.userId)
      throw new MoneyOutError("self_decision");
    const status: RefundStatus =
      input.decision === "approve" ? "approved" : "rejected";
    await tx
      .update(ref)
      .set({
        status,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
        decisionNote: note,
      })
      .where(eq(ref.id, row.id));
    // Phase 49: an approved online refund is queued for the gateway in this same transaction (the outbox).
    if (status === "approved" && row.method === "online")
      await queueGatewayRefundTx(tx, {
        tenantId: context.tenantId,
        refundId: row.id,
        paymentId: row.paymentId,
        amountPaise: row.amountPaise,
        reference: row.reference!,
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: status === "approved" ? "refund.approved" : "refund.rejected",
      resourceType: "payment",
      resourceId: row.paymentId,
      newValues: { refundId: row.id, amountPaise: row.amountPaise },
      reason: note,
    });
  });
}

/** The requester withdraws a refund that is still requested. Audited. */
export async function cancelRefund(
  db: Database,
  context: AccessContext,
  refundId: string,
): Promise<void> {
  assertCan(context, "fees.refund");
  const id = idSchema.safeParse(refundId);
  if (!id.success) throw new FinanceNotFoundError("payment");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(ref)
      .where(and(eq(ref.tenantId, context.tenantId), eq(ref.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId))
      throw new FinanceNotFoundError("payment");
    if (row.requestedByUserId !== context.userId) throw new AccessDeniedError();
    if (row.status !== "requested") throw new MoneyOutError("state");
    await tx
      .update(ref)
      .set({ status: "cancelled", decidedAt: new Date() })
      .where(eq(ref.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "refund.cancelled",
      resourceType: "payment",
      resourceId: row.paymentId,
      newValues: { refundId: row.id },
    });
  });
}

export type RefundView = {
  id: string;
  paymentId: string;
  feeAccountId: string;
  studentName: string;
  amountPaise: number;
  method: RefundMethod;
  reference: string | null;
  paidOn: string;
  reason: string;
  status: RefundStatus;
  requestedByUserId: string;
  requestedByName: string;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
};

async function loadRefunds(
  db: Database,
  context: AccessContext,
  where: SQL | undefined,
  limit = 200,
): Promise<RefundView[]> {
  const st = schema.students;
  const requester = alias(schema.users, "requester");
  const decider = alias(schema.users, "decider");
  const rows = await db
    .select({
      id: ref.id,
      paymentId: ref.paymentId,
      feeAccountId: ref.feeAccountId,
      studentName: st.fullName,
      amountPaise: ref.amountPaise,
      method: ref.method,
      reference: ref.reference,
      paidOn: ref.paidOn,
      reason: ref.reason,
      status: ref.status,
      requestedByUserId: ref.requestedByUserId,
      requestedByName: requester.name,
      decidedByName: decider.name,
      decidedAt: ref.decidedAt,
      decisionNote: ref.decisionNote,
      createdAt: ref.createdAt,
    })
    .from(ref)
    .innerJoin(
      pay,
      and(eq(pay.tenantId, ref.tenantId), eq(pay.id, ref.paymentId)),
    )
    .innerJoin(st, and(eq(st.tenantId, pay.tenantId), eq(st.id, pay.studentId)))
    .innerJoin(requester, eq(requester.id, ref.requestedByUserId))
    .leftJoin(decider, eq(decider.id, ref.decidedByUserId))
    .where(
      and(
        eq(ref.tenantId, context.tenantId),
        branchVisibility(context, ref.branchId),
        where,
      ),
    )
    .orderBy(
      sql`case when ${ref.status} = 'requested' then 0 else 1 end`,
      desc(ref.createdAt),
    )
    .limit(limit);
  return rows.map((r) => ({
    ...r,
    method: r.method as RefundMethod,
    status: r.status as RefundStatus,
  }));
}

/** Refunds of one payment (`fees.read`). */
export async function listRefundsForPayment(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<RefundView[]> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(paymentId);
  if (!id.success) return [];
  return loadRefunds(db, context, eq(ref.paymentId, id.data));
}

/** Refunds in the person's branches, requested first (`fees.read`). */
export async function listRefunds(
  db: Database,
  context: AccessContext,
  filter: { status?: RefundStatus } = {},
): Promise<RefundView[]> {
  assertCan(context, "fees.read");
  return loadRefunds(
    db,
    context,
    filter.status ? eq(ref.status, filter.status) : undefined,
  );
}

// ---------------------------------------------------------------- adjustments

export const adjustmentSchema = z.object({
  invoiceId: idSchema,
  kind: z.enum(ADJUSTMENT_KINDS, "Choose write-off or correction."),
  amount: amountSchema,
  reason: reasonSchema,
});
export type AdjustmentInput = z.input<typeof adjustmentSchema>;

/** Lowers what one invoice asks for (`fees.adjust`). Audited. */
export async function recordAdjustment(
  db: Database,
  context: AccessContext,
  input: AdjustmentInput,
): Promise<{ id: string }> {
  assertCan(context, "fees.adjust");
  const data = adjustmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const [invoice] = await tx
      .select({
        id: inv.id,
        feeAccountId: inv.feeAccountId,
        branchId: inv.branchId,
        invoiceNumber: inv.invoiceNumber,
      })
      .from(inv)
      .where(
        and(eq(inv.tenantId, context.tenantId), eq(inv.id, data.invoiceId)),
      )
      .for("update");
    if (!invoice || !canAccessBranch(context, invoice.branchId))
      throw new FinanceNotFoundError("invoice");
    let row: { id: string } | undefined;
    try {
      [row] = await tx
        .insert(adj)
        .values({
          tenantId: context.tenantId,
          invoiceId: invoice.id,
          feeAccountId: invoice.feeAccountId,
          branchId: invoice.branchId,
          kind: data.kind,
          amountPaise: data.amount,
          reason: data.reason,
          createdByUserId: context.userId,
        })
        .returning({ id: adj.id });
    } catch (error) {
      const c = constraintOf(error);
      if (c === "fee_adjustments_within_invoice")
        throw new MoneyOutError("over_invoice");
      if (c === "fee_adjustments_invoice_live")
        throw new MoneyOutError("invoice_cancelled");
      throw error;
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "invoice.adjusted",
      resourceType: "fee_invoice",
      resourceId: invoice.id,
      newValues: {
        adjustmentId: row!.id,
        kind: data.kind,
        amountPaise: data.amount,
      },
      reason: data.reason,
    });
    return { id: row!.id };
  });
}

/** Undoes an adjustment by recording its reversal (`fees.adjust`, reason). Reversing twice changes nothing. */
export async function reverseAdjustment(
  db: Database,
  context: AccessContext,
  input: { adjustmentId: string; reason: string },
): Promise<{ status: "reversed" | "already_reversed" }> {
  assertCan(context, "fees.adjust");
  const id = idSchema.safeParse(input.adjustmentId);
  if (!id.success) throw new FinanceNotFoundError("invoice");
  const reason = reasonSchema.parse(input.reason);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(adj)
      .where(and(eq(adj.tenantId, context.tenantId), eq(adj.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId))
      throw new FinanceNotFoundError("invoice");
    if (row.reversedAt) return { status: "already_reversed" as const };
    await tx
      .update(adj)
      .set({
        reversedAt: new Date(),
        reversedByUserId: context.userId,
        reversalReason: reason,
      })
      .where(eq(adj.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "invoice.adjustment_reversed",
      resourceType: "fee_invoice",
      resourceId: row.invoiceId,
      newValues: { adjustmentId: row.id, amountPaise: row.amountPaise },
      reason,
    });
    return { status: "reversed" as const };
  });
}

export type AdjustmentView = {
  id: string;
  invoiceId: string;
  kind: AdjustmentKind;
  amountPaise: number;
  reason: string;
  createdByName: string;
  createdAt: Date;
  reversal: { reason: string; at: Date; byName: string } | null;
};

/** Adjustments of some invoices (`fees.read`), newest first. */
export async function listAdjustments(
  db: Database,
  context: AccessContext,
  invoiceIds: string[],
): Promise<AdjustmentView[]> {
  assertCan(context, "fees.read");
  const ids = invoiceIds.filter((i) => idSchema.safeParse(i).success);
  if (ids.length === 0) return [];
  const creator = alias(schema.users, "creator");
  const reverser = alias(schema.users, "reverser");
  const rows = await db
    .select({
      id: adj.id,
      invoiceId: adj.invoiceId,
      kind: adj.kind,
      amountPaise: adj.amountPaise,
      reason: adj.reason,
      createdByName: creator.name,
      createdAt: adj.createdAt,
      reversedAt: adj.reversedAt,
      reversalReason: adj.reversalReason,
      reversedByName: reverser.name,
    })
    .from(adj)
    .innerJoin(creator, eq(creator.id, adj.createdByUserId))
    .leftJoin(reverser, eq(reverser.id, adj.reversedByUserId))
    .where(
      and(
        eq(adj.tenantId, context.tenantId),
        inArray(adj.invoiceId, ids),
        branchVisibility(context, adj.branchId),
      ),
    )
    .orderBy(desc(adj.createdAt));
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoiceId,
    kind: r.kind as AdjustmentKind,
    amountPaise: r.amountPaise,
    reason: r.reason,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    reversal: r.reversedAt
      ? {
          reason: r.reversalReason ?? "",
          at: r.reversedAt,
          byName: r.reversedByName ?? "",
        }
      : null,
  }));
}
