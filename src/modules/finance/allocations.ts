import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AllocationExceedsInvoiceError,
  AllocationExceedsPaymentError,
  FinanceNotFoundError,
  InvoiceCancelledError,
  PaymentReversedError,
  constraintOf,
} from "./errors";
import {
  adjustedByInvoice,
  allocatedByInvoice,
  refundsHeldByPayment,
  allocatedByPayment,
  cancelledSql,
  reversedPaymentSql,
} from "./ledger";
import { addPaise } from "./money";
import { addReceiptLinesTx } from "./receipts";
import { amountSchema, idSchema } from "./validators";

/**
 * Allocating payments to invoices (Phase 17A.2, README §10.4-10.5, ADR-0020).
 *
 * Needs `fees.collect`, the payment's branch and each invoice's branch. A payment may be spread over its student's
 * invoices in any of their fee accounts; each account's ledger stays separate because every allocation names one
 * invoice of one account. What is not allocated stays on the payment as an advance, to allocate later.
 *
 * Locking, always in this order so two requests can never wait on each other in a circle: the payment row first, then
 * the invoices by id. The database trigger takes the same locks again and re-checks every limit, so the service's checks
 * are for clear messages and the trigger is the guarantee. A request is idempotent on its key: repeating it returns the
 * rows it made. Nothing here logs; the audit log records each allocation.
 */
const pay = schema.payments;
const alloc = schema.paymentAllocations;
const inv = schema.feeInvoices;
const item = schema.feeInvoiceItems;
const fa = schema.feeAccounts;
const e = schema.studentEnrollments;

const keySchema = z
  .string()
  .trim()
  .min(8, "Reload the page and try again.")
  .max(100, "Reload the page and try again.");

const allocateSchema = z
  .object({
    paymentId: idSchema,
    idempotencyKey: keySchema,
    lines: z
      .array(z.object({ invoiceId: idSchema, amount: amountSchema }))
      .min(1, "Choose an invoice and an amount.")
      .max(50),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (const line of data.lines) {
      if (seen.has(line.invoiceId)) {
        ctx.addIssue({
          code: "custom",
          path: ["lines"],
          message: "Each invoice can appear once.",
        });
      }
      seen.add(line.invoiceId);
    }
  });

export type AllocateInput = {
  paymentId: string;
  idempotencyKey: string;
  lines: { invoiceId: string; amount: string | number }[];
};
export type AllocateOldestFirstInput = {
  paymentId: string;
  idempotencyKey: string;
};
export type AllocateResult = {
  status: "created" | "existing" | "nothing_to_allocate";
  /** Paise this request allocated. */
  allocatedPaise: number;
  /** Paise of the payment still not allocated (the advance) after it. */
  remainingPaise: number;
};

type LockedPayment = {
  id: string;
  branchId: string;
  studentId: string;
  amountPaise: number;
  reversed: boolean;
};

type OpenInvoice = {
  id: string;
  invoiceNumber: string;
  branchId: string;
  feeAccountId: string;
  periodMonth: string;
  dueOn: string;
  studentId: string;
  cancelled: boolean;
  outstandingPaise: number;
};

async function lockPayment(
  tx: DbTransaction,
  context: AccessContext,
  paymentId: string,
): Promise<LockedPayment> {
  const [row] = await tx
    .select({
      id: pay.id,
      branchId: pay.branchId,
      studentId: pay.studentId,
      amountPaise: pay.amountPaise,
      reversed: sql<boolean>`${reversedPaymentSql(pay.tenantId, pay.id)}`,
    })
    .from(pay)
    .where(and(eq(pay.tenantId, context.tenantId), eq(pay.id, paymentId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new FinanceNotFoundError("payment");
  }
  return row;
}

async function remainingOf(
  tx: DbTransaction,
  tenantId: string,
  payment: LockedPayment,
): Promise<number> {
  if (payment.reversed) return 0;
  const used = await allocatedByPayment(tx, tenantId, [payment.id]);
  const refunded = await refundsHeldByPayment(tx, tenantId, [payment.id]);
  return (
    payment.amountPaise -
    (used.get(payment.id) ?? 0) -
    (refunded.get(payment.id) ?? 0)
  );
}

/** The rows an earlier request with this key made for this payment, if any. */
async function earlierRequest(
  tx: DbTransaction,
  tenantId: string,
  paymentId: string,
  key: string,
): Promise<number | null> {
  const rows = await tx
    .select({ paymentId: alloc.paymentId, amountPaise: alloc.amountPaise })
    .from(alloc)
    .where(and(eq(alloc.tenantId, tenantId), eq(alloc.idempotencyKey, key)));
  if (rows.length === 0) return null;
  if (rows.some((row) => row.paymentId !== paymentId)) {
    throw new FinanceNotFoundError("allocation");
  }
  return rows.reduce((sum, row) => addPaise(sum, row.amountPaise), 0);
}

/**
 * Locks invoices by id and works out what each still owes. With `invoiceIds`, exactly those (any state); otherwise every
 * live invoice of the student.
 */
async function lockInvoices(
  tx: DbTransaction,
  tenantId: string,
  filter: { invoiceIds: string[] } | { studentId: string },
): Promise<OpenInvoice[]> {
  const rows = await tx
    .select({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      branchId: inv.branchId,
      feeAccountId: inv.feeAccountId,
      periodMonth: inv.periodMonth,
      dueOn: inv.dueOn,
      studentId: e.studentId,
      cancelled: sql<boolean>`${cancelledSql(inv.tenantId, inv.id)}`,
    })
    .from(inv)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, inv.tenantId), eq(fa.id, inv.feeAccountId)),
    )
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .where(
      and(
        eq(inv.tenantId, tenantId),
        "invoiceIds" in filter
          ? inArray(inv.id, filter.invoiceIds)
          : and(
              eq(e.studentId, filter.studentId),
              sql`not ${cancelledSql(inv.tenantId, inv.id)}`,
            ),
      ),
    )
    .orderBy(asc(inv.id))
    .for("update", { of: inv });
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const totals = await tx
    .select({
      invoiceId: item.invoiceId,
      total: sql<string>`sum(${item.amountPaise})::text`,
    })
    .from(item)
    .where(and(eq(item.tenantId, tenantId), inArray(item.invoiceId, ids)))
    .groupBy(item.invoiceId);
  const totalById = new Map(totals.map((t) => [t.invoiceId, Number(t.total)]));
  const allocated = await allocatedByInvoice(tx, tenantId, ids);
  const adjusted = await adjustedByInvoice(tx, tenantId, ids);
  return rows.map((row) => ({
    ...row,
    outstandingPaise: row.cancelled
      ? 0
      : (totalById.get(row.id) ?? 0) -
        (allocated.get(row.id) ?? 0) -
        (adjusted.get(row.id) ?? 0),
  }));
}

/** Inserts the allocations and their audit row. The trigger re-checks every limit under the same locks. */
async function insertAllocations(
  tx: DbTransaction,
  context: AccessContext,
  payment: LockedPayment,
  key: string,
  lines: { invoice: OpenInvoice; amountPaise: number }[],
): Promise<number> {
  let created: { id: string; amountPaise: number }[];
  try {
    created = await tx
      .insert(alloc)
      .values(
        lines.map((line) => ({
          tenantId: context.tenantId,
          paymentId: payment.id,
          invoiceId: line.invoice.id,
          feeAccountId: line.invoice.feeAccountId,
          periodMonth: line.invoice.periodMonth,
          amountPaise: line.amountPaise,
          idempotencyKey: key,
          allocatedByUserId: context.userId,
        })),
      )
      .returning({ id: alloc.id, amountPaise: alloc.amountPaise });
  } catch (error) {
    const constraint = constraintOf(error);
    if (constraint === "payment_allocations_within_payment") {
      throw new AllocationExceedsPaymentError();
    }
    if (constraint === "payment_allocations_within_invoice") {
      throw new AllocationExceedsInvoiceError(
        lines.map((l) => l.invoice.invoiceNumber).join(", "),
      );
    }
    if (constraint === "payment_allocations_payment_live") {
      throw new PaymentReversedError();
    }
    if (constraint === "payment_allocations_invoice_live") {
      throw new InvoiceCancelledError(
        lines.map((l) => l.invoice.invoiceNumber).join(", "),
      );
    }
    throw error;
  }
  // Each allocation's receipt line, in the same transaction (18A.1).
  await addReceiptLinesTx(tx, context, payment, created);
  const total = lines.reduce((sum, l) => addPaise(sum, l.amountPaise), 0);
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "payment.allocated",
    resourceType: "payment",
    resourceId: payment.id,
    newValues: {
      totalPaise: total,
      lines: lines.map((l) => ({
        invoiceId: l.invoice.id,
        invoiceNumber: l.invoice.invoiceNumber,
        amountPaise: l.amountPaise,
      })),
    },
  });
  return total;
}

/** Allocates chosen amounts of a payment to chosen invoices of its student. */
export async function allocatePayment(
  db: Database,
  context: AccessContext,
  input: AllocateInput,
): Promise<AllocateResult> {
  assertCan(context, "fees.collect");
  if (!idSchema.safeParse(input.paymentId).success) {
    throw new FinanceNotFoundError("payment");
  }
  const data = allocateSchema.parse(input);
  return db.transaction(async (tx) => {
    const payment = await lockPayment(tx, context, data.paymentId);
    const earlier = await earlierRequest(
      tx,
      context.tenantId,
      payment.id,
      data.idempotencyKey,
    );
    if (earlier !== null) {
      return {
        status: "existing" as const,
        allocatedPaise: earlier,
        remainingPaise: await remainingOf(tx, context.tenantId, payment),
      };
    }
    if (payment.reversed) throw new PaymentReversedError();
    const invoices = await lockInvoices(tx, context.tenantId, {
      invoiceIds: data.lines.map((l) => l.invoiceId),
    });
    const byId = new Map(invoices.map((i) => [i.id, i]));
    const lines = data.lines.map((line) => {
      const invoice = byId.get(line.invoiceId);
      if (
        !invoice ||
        invoice.studentId !== payment.studentId ||
        !canAccessBranch(context, invoice.branchId)
      ) {
        throw new FinanceNotFoundError("invoice");
      }
      if (invoice.cancelled) {
        throw new InvoiceCancelledError(invoice.invoiceNumber);
      }
      if (line.amount > invoice.outstandingPaise) {
        throw new AllocationExceedsInvoiceError(invoice.invoiceNumber);
      }
      return { invoice, amountPaise: line.amount };
    });
    const remaining = await remainingOf(tx, context.tenantId, payment);
    const wanted = lines.reduce((sum, l) => addPaise(sum, l.amountPaise), 0);
    if (wanted > remaining) throw new AllocationExceedsPaymentError();
    const allocated = await insertAllocations(
      tx,
      context,
      payment,
      data.idempotencyKey,
      lines,
    );
    return {
      status: "created" as const,
      allocatedPaise: allocated,
      remainingPaise: remaining - allocated,
    };
  });
}

/**
 * Allocates what is left of a payment to its student's invoices that still owe something, oldest due date first, in
 * the person's branches. Whatever is left after every invoice is covered stays on the payment as an advance.
 */
export async function allocatePaymentOldestFirst(
  db: Database,
  context: AccessContext,
  input: AllocateOldestFirstInput,
): Promise<AllocateResult> {
  assertCan(context, "fees.collect");
  if (!idSchema.safeParse(input.paymentId).success) {
    throw new FinanceNotFoundError("payment");
  }
  const key = keySchema.parse(input.idempotencyKey);
  return db.transaction(async (tx) => {
    const payment = await lockPayment(tx, context, input.paymentId);
    const earlier = await earlierRequest(tx, context.tenantId, payment.id, key);
    if (earlier !== null) {
      return {
        status: "existing" as const,
        allocatedPaise: earlier,
        remainingPaise: await remainingOf(tx, context.tenantId, payment),
      };
    }
    if (payment.reversed) throw new PaymentReversedError();
    let remaining = await remainingOf(tx, context.tenantId, payment);
    const open = (
      await lockInvoices(tx, context.tenantId, { studentId: payment.studentId })
    )
      .filter(
        (i) => i.outstandingPaise > 0 && canAccessBranch(context, i.branchId),
      )
      .sort(
        (a, b) =>
          a.dueOn.localeCompare(b.dueOn) ||
          a.periodMonth.localeCompare(b.periodMonth) ||
          a.invoiceNumber.localeCompare(b.invoiceNumber),
      );
    const lines: { invoice: OpenInvoice; amountPaise: number }[] = [];
    for (const invoice of open) {
      if (remaining <= 0) break;
      const amountPaise = Math.min(remaining, invoice.outstandingPaise);
      lines.push({ invoice, amountPaise });
      remaining -= amountPaise;
    }
    if (lines.length === 0) {
      return {
        status: "nothing_to_allocate" as const,
        allocatedPaise: 0,
        remainingPaise: remaining,
      };
    }
    const allocated = await insertAllocations(tx, context, payment, key, lines);
    return {
      status: "created" as const,
      allocatedPaise: allocated,
      remainingPaise: remaining,
    };
  });
}

export type AllocationView = {
  id: string;
  paymentId: string;
  invoiceId: string;
  invoiceNumber: string;
  feeAccountId: string;
  period: string;
  amountPaise: number;
  allocatedByName: string;
  createdAt: Date;
  /** Set once the allocation is reversed (17B.1). */
  reversal: { reason: string; reversedAt: Date; reversedByName: string } | null;
};

async function loadAllocations(
  db: Database,
  context: AccessContext,
  where: ReturnType<typeof eq>,
): Promise<AllocationView[]> {
  const u = schema.users;
  const rv = schema.paymentAllocationReversals;
  const reverser = alias(schema.users, "reverser");
  const rows = await db
    .select({
      reversalReason: rv.reason,
      reversedAt: rv.createdAt,
      reversedByName: reverser.name,
      id: alloc.id,
      paymentId: alloc.paymentId,
      invoiceId: alloc.invoiceId,
      invoiceNumber: inv.invoiceNumber,
      feeAccountId: alloc.feeAccountId,
      periodMonth: alloc.periodMonth,
      amountPaise: alloc.amountPaise,
      allocatedByName: u.name,
      createdAt: alloc.createdAt,
      invoiceBranchId: inv.branchId,
      paymentBranchId: pay.branchId,
    })
    .from(alloc)
    .innerJoin(
      inv,
      and(eq(inv.tenantId, alloc.tenantId), eq(inv.id, alloc.invoiceId)),
    )
    .innerJoin(
      pay,
      and(eq(pay.tenantId, alloc.tenantId), eq(pay.id, alloc.paymentId)),
    )
    .innerJoin(u, eq(u.id, alloc.allocatedByUserId))
    .leftJoin(
      rv,
      and(eq(rv.tenantId, alloc.tenantId), eq(rv.allocationId, alloc.id)),
    )
    .leftJoin(reverser, eq(reverser.id, rv.reversedByUserId))
    .where(and(eq(alloc.tenantId, context.tenantId), where))
    .orderBy(desc(alloc.createdAt), asc(inv.invoiceNumber));
  return rows
    .filter(
      (row) =>
        canAccessBranch(context, row.invoiceBranchId) ||
        canAccessBranch(context, row.paymentBranchId),
    )
    .map((row) => ({
      id: row.id,
      paymentId: row.paymentId,
      invoiceId: row.invoiceId,
      invoiceNumber: row.invoiceNumber,
      feeAccountId: row.feeAccountId,
      period: row.periodMonth.slice(0, 7),
      amountPaise: row.amountPaise,
      allocatedByName: row.allocatedByName,
      createdAt: row.createdAt,
      reversal: row.reversedAt
        ? {
            reason: row.reversalReason ?? "",
            reversedAt: row.reversedAt,
            reversedByName: row.reversedByName ?? "",
          }
        : null,
    }));
}

/** The allocations of one payment, for its page. The caller has already found the payment in scope. */
export async function listAllocationsForPayment(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<AllocationView[]> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(paymentId);
  if (!id.success) return [];
  return loadAllocations(db, context, eq(alloc.paymentId, id.data));
}

/** The payments applied to one invoice, for its page. */
export async function listAllocationsForInvoice(
  db: Database,
  context: AccessContext,
  invoiceId: string,
): Promise<AllocationView[]> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(invoiceId);
  if (!id.success) return [];
  return loadAllocations(db, context, eq(alloc.invoiceId, id.data));
}
