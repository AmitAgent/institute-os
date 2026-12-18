import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/db/schema/finance";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { queueReceiptMessage } from "@/modules/notifications/queue";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  FinanceNotFoundError,
  IdempotencyKeyReusedError,
  PaymentDateInvalidError,
} from "./errors";
import { todayInInstitute } from "./invoices";
import {
  accountPosition,
  allocatedByPayment,
  refundsHeldByPayment,
} from "./ledger";
import { issueReceiptTx } from "./receipts";
import { amountSchema, idSchema } from "./validators";

/**
 * Payments (Phase 17A.1, README §10.4, ADR-0020).
 *
 * `recordPayment` stores one payment received at a fee account: cash, UPI or bank transfer, by the person who
 * collected or confirmed it (`fees.collect`, the account's branch). It is idempotent on the key the server-rendered
 * form carries: the insert is `ON CONFLICT DO NOTHING` on (institute, key), so a repeated or parallel submission finds
 * the stored row and creates nothing. The same key with different details is refused rather than guessed at. Only
 * the stored row is proof of payment, never a message in the browser. Nothing here logs; the audit log records it.
 */
const pay = schema.payments;
const fa = schema.feeAccounts;

export { PAYMENT_METHODS, type PaymentMethod };

const MAX_DAYS_BACK = 366;

const optionalText = (max: number, message: string) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().max(max, message).optional(),
  );

const recordSchema = z
  .object({
    feeAccountId: idSchema,
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "Reload the page and try again.")
      .max(100, "Reload the page and try again."),
    amount: amountSchema,
    method: z.enum(PAYMENT_METHODS, "Choose how the money was paid."),
    reference: optionalText(100, "Use at most 100 characters."),
    receivedOn: z.preprocess(
      (value) =>
        typeof value === "string" && value.trim() === "" ? undefined : value,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day the money was received.")
        .refine((v) => realDay(v) !== null, "Choose a real day.")
        .optional(),
    ),
    note: optionalText(500, "Use at most 500 characters."),
  })
  .superRefine((data, ctx) => {
    if (data.method !== "cash" && !data.reference) {
      ctx.addIssue({
        code: "custom",
        path: ["reference"],
        message:
          "Enter the UPI transaction id or bank reference, so the payment can be matched to the statement.",
      });
    }
  });

/** A real calendar day as YYYY-MM-DD, or null ("2026-02-30" is not one). */
function realDay(value: string): string | null {
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return date.toISOString().slice(0, 10) === value ? value : null;
}
function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

export type RecordPaymentInput = {
  feeAccountId: string;
  idempotencyKey: string;
  amount: string | number;
  method: string;
  reference?: string;
  /** YYYY-MM-DD in the institute's time zone. Empty means today. */
  receivedOn?: string;
  note?: string;
};
export type RecordPaymentResult = {
  status: "created" | "existing";
  paymentId: string;
};

export async function recordPayment(
  db: Database,
  context: AccessContext,
  input: RecordPaymentInput,
  /** Phase 49: only the gateway settlement (`finance/online.ts`) records `online` payments. */
  options: { fromGateway?: boolean } = {},
): Promise<RecordPaymentResult> {
  assertCan(context, "fees.collect");
  if (!idSchema.safeParse(input.feeAccountId).success) {
    throw new FinanceNotFoundError("fee account");
  }
  const data = recordSchema.parse(input);
  if ((data.method === "online") !== Boolean(options.fromGateway))
    throw new z.ZodError([
      {
        code: "custom",
        path: ["method"],
        message: "Choose how the money was paid.",
        input: data.method,
      },
    ]);
  const tenantId = context.tenantId;
  const today = await todayInInstitute(db, tenantId);
  const receivedOn = data.receivedOn ?? today;
  if (receivedOn > today) throw new PaymentDateInvalidError("future");
  const earliest = shiftDay(today, -MAX_DAYS_BACK);
  if (receivedOn < earliest) throw new PaymentDateInvalidError("too_old");

  return db.transaction(async (tx) => {
    const e = schema.studentEnrollments;
    const [account] = await tx
      .select({ id: fa.id, branchId: fa.branchId, studentId: e.studentId })
      .from(fa)
      .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
      .where(and(eq(fa.tenantId, tenantId), eq(fa.id, data.feeAccountId)))
      .for("share", { of: fa });
    if (!account || !canAccessBranch(context, account.branchId)) {
      throw new FinanceNotFoundError("fee account");
    }
    const values = {
      tenantId,
      feeAccountId: account.id,
      branchId: account.branchId,
      studentId: account.studentId,
      method: data.method,
      reference: data.reference ?? null,
      amountPaise: data.amount,
      receivedOn,
      note: data.note ?? null,
      idempotencyKey: data.idempotencyKey,
      collectedByUserId: context.userId,
    };
    const [created] = await tx
      .insert(pay)
      .values(values)
      .onConflictDoNothing({ target: [pay.tenantId, pay.idempotencyKey] })
      .returning({ id: pay.id });
    if (!created) {
      const [existing] = await tx
        .select({
          id: pay.id,
          feeAccountId: pay.feeAccountId,
          method: pay.method,
          reference: pay.reference,
          amountPaise: pay.amountPaise,
          receivedOn: pay.receivedOn,
        })
        .from(pay)
        .where(
          and(
            eq(pay.tenantId, tenantId),
            eq(pay.idempotencyKey, data.idempotencyKey),
          ),
        );
      const same =
        existing &&
        existing.feeAccountId === values.feeAccountId &&
        existing.method === values.method &&
        existing.reference === values.reference &&
        existing.amountPaise === values.amountPaise &&
        existing.receivedOn === values.receivedOn;
      if (!same) throw new IdempotencyKeyReusedError();
      return { status: "existing" as const, paymentId: existing.id };
    }
    // The receipt is issued in the same transaction (18A.1): a payment never exists without one.
    // Phase 42: what the account still owes right after this payment, printed on the receipt and never recomputed.
    await issueReceiptTx(tx, context, {
      id: created.id,
      branchId: account.branchId,
      amountPaise: data.amount,
      balanceAfterPaise: await accountPosition(tx, tenantId, account.id),
    });
    // Phase 25B.1: the receipt's WhatsApp message, queued with the payment and never able to undo it.
    await queueReceiptMessage(tx, {
      tenantId: context.tenantId,
      userId: context.userId,
      paymentId: created.id,
    });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: options.fromGateway
        ? "payment.recorded_online"
        : "payment.recorded",
      resourceType: "payment",
      resourceId: created.id,
      newValues: {
        feeAccountId: account.id,
        method: data.method,
        amountPaise: data.amount,
        receivedOn,
        hasReference: Boolean(data.reference),
      },
    });
    return { status: "created" as const, paymentId: created.id };
  });
}

export type PaymentView = {
  id: string;
  feeAccountId: string;
  branchId: string;
  branchName: string;
  programName: string;
  studentId: string;
  studentName: string;
  admissionNumber: string | null;
  method: PaymentMethod;
  reference: string | null;
  amountPaise: number;
  receivedOn: string;
  note: string | null;
  collectedByName: string;
  createdAt: Date;
  /** Paise applied to invoices by live allocations. */
  allocatedPaise: number;
  /** Paise not yet applied and not refunded: the advance. Zero once the payment is reversed. */
  unallocatedPaise: number;
  /** Paise held by refunds requested or approved (Phase 42). */
  refundedPaise: number;
  /** Set once the payment is reversed (17B.1). */
  reversal: { reason: string; reversedAt: Date; reversedByName: string } | null;
};

/** Payments in the person's branches, newest first. */
async function loadPayments(
  db: DbExecutor,
  context: AccessContext,
  where: SQL | undefined,
  limit: number,
): Promise<PaymentView[]> {
  const e = schema.studentEnrollments;
  const st = schema.students;
  const br = schema.branches;
  const bp = schema.branchPrograms;
  const pr = schema.programs;
  const u = schema.users;
  const rv = schema.paymentReversals;
  const reverser = alias(schema.users, "reverser");
  const rows = await db
    .select({
      reversalReason: rv.reason,
      reversedAt: rv.createdAt,
      reversedByName: reverser.name,
      id: pay.id,
      feeAccountId: pay.feeAccountId,
      branchId: pay.branchId,
      branchName: br.name,
      programName: pr.name,
      studentId: st.id,
      studentName: st.fullName,
      admissionNumber: st.admissionNumber,
      method: pay.method,
      reference: pay.reference,
      amountPaise: pay.amountPaise,
      receivedOn: pay.receivedOn,
      note: pay.note,
      collectedByName: u.name,
      createdAt: pay.createdAt,
    })
    .from(pay)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, pay.tenantId), eq(fa.id, pay.feeAccountId)),
    )
    .innerJoin(e, and(eq(e.tenantId, fa.tenantId), eq(e.id, fa.enrollmentId)))
    .innerJoin(st, and(eq(st.tenantId, pay.tenantId), eq(st.id, pay.studentId)))
    .innerJoin(br, and(eq(br.tenantId, pay.tenantId), eq(br.id, pay.branchId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, fa.tenantId), eq(bp.id, fa.branchProgramId)),
    )
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .innerJoin(u, eq(u.id, pay.collectedByUserId))
    .leftJoin(rv, and(eq(rv.tenantId, pay.tenantId), eq(rv.paymentId, pay.id)))
    .leftJoin(reverser, eq(reverser.id, rv.reversedByUserId))
    .where(
      and(
        eq(pay.tenantId, context.tenantId),
        branchVisibility(context, pay.branchId),
        where,
      ),
    )
    .orderBy(desc(pay.receivedOn), desc(pay.createdAt))
    .limit(limit);
  const ids = rows.map((row) => row.id);
  const allocated = await allocatedByPayment(db, context.tenantId, ids);
  const refunded = await refundsHeldByPayment(db, context.tenantId, ids);
  return rows.map(({ reversalReason, reversedAt, reversedByName, ...row }) => {
    const allocatedPaise = allocated.get(row.id) ?? 0;
    const refundedPaise = refunded.get(row.id) ?? 0;
    return {
      ...row,
      method: row.method as PaymentMethod,
      allocatedPaise,
      refundedPaise,
      unallocatedPaise: reversedAt
        ? 0
        : row.amountPaise - allocatedPaise - refundedPaise,
      reversal: reversedAt
        ? {
            reason: reversalReason ?? "",
            reversedAt,
            reversedByName: reversedByName ?? "",
          }
        : null,
    };
  });
}

export async function getPaymentRecord(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<PaymentView | null> {
  assertCan(context, "fees.read");
  const id = idSchema.safeParse(paymentId);
  if (!id.success) return null;
  const [row] = await loadPayments(db, context, eq(pay.id, id.data), 1);
  return row ?? null;
}

export const PAYMENT_LIST_LIMIT = 200;

/**
 * Recent payments in the person's branches, optionally of one method, or for one fee account: taken there, or with
 * allocations to its invoices.
 */
export async function listPaymentRecords(
  db: Database,
  context: AccessContext,
  filters: { method?: string; feeAccountId?: string } = {},
): Promise<PaymentView[]> {
  assertCan(context, "fees.read");
  const method = (PAYMENT_METHODS as readonly string[]).includes(
    filters.method ?? "",
  )
    ? filters.method
    : undefined;
  const account = idSchema.safeParse(filters.feeAccountId);
  if (filters.feeAccountId !== undefined && !account.success) return [];
  return loadPayments(
    db,
    context,
    and(
      method ? eq(pay.method, method) : undefined,
      account.success
        ? or(
            eq(pay.feeAccountId, account.data),
            sql`exists (select 1 from ${schema.paymentAllocations} where ${schema.paymentAllocations.tenantId} = ${pay.tenantId} and ${schema.paymentAllocations.paymentId} = ${pay.id} and ${schema.paymentAllocations.feeAccountId} = ${account.data})`,
          )
        : undefined,
    ),
    PAYMENT_LIST_LIMIT,
  );
}
