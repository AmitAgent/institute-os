import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { PaymentGateway } from "@/integrations/payments/types";
import { writeAuditLog } from "@/modules/audit";
import {
  INTENT_MINUTES,
  invoiceOutstanding,
  OnlinePaymentError,
  settleCapturedPayment,
} from "@/modules/finance/online";
import { addPaise } from "@/modules/finance/money";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { getMyChild, getMyChildFees, myGuardianId } from "./children";

/**
 * A parent pays fees online (Phase 49, ADR-0057). Only for a child they may see WITH fees, an invoice of one of
 * the child's visible enrollments, and the amount the server works out (what the invoice still owes): the browser
 * never sends an amount. The money is recorded only when the gateway itself says it is captured, here or by webhook.
 */
const pi = schema.paymentIntents;

export type StartedPayment = {
  intentId: string;
  orderId: string;
  amountPaise: number;
  publicKey: string;
  gateway: "mock" | "razorpay";
  mode: "test" | "live";
  invoiceNumber: string;
  studentName: string;
};

type Start = { studentId: string };
type Owed = NonNullable<Awaited<ReturnType<typeof invoiceOutstanding>>>;

/** The child, with fees, and this parent's guardian record; or refused. */
async function payFor(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  studentId: string,
) {
  assertCan(context, "portal.parent.access");
  if (gateway.kind === "off" || !gateway.publicKey)
    throw new OnlinePaymentError("off");
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("fees"))
    throw new OnlinePaymentError("not_found");
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) throw new OnlinePaymentError("not_found");
  return { child, guardianId };
}

/** One invoice: what it still owes. */
export async function startOnlinePayment(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  input: Start & { invoiceId: string },
): Promise<StartedPayment> {
  const who = await payFor(db, context, gateway, input.studentId);
  const enrollmentIds = who.child.enrollments.map((e) => e.enrollmentId);
  if (!/^[0-9a-f-]{36}$/i.test(input.invoiceId) || enrollmentIds.length === 0)
    throw new OnlinePaymentError("not_found");
  const [invoice] = await db
    .select({ id: schema.feeInvoices.id })
    .from(schema.feeInvoices)
    .innerJoin(
      schema.feeAccounts,
      and(
        eq(schema.feeAccounts.tenantId, schema.feeInvoices.tenantId),
        eq(schema.feeAccounts.id, schema.feeInvoices.feeAccountId),
      ),
    )
    .where(
      and(
        eq(schema.feeInvoices.tenantId, context.tenantId),
        eq(schema.feeInvoices.id, input.invoiceId),
        inArray(schema.feeAccounts.enrollmentId, enrollmentIds),
      ),
    );
  if (!invoice) throw new OnlinePaymentError("not_found");
  return start(db, context, gateway, who, [invoice.id]);
}

/**
 * Everything overdue in one program of the child, in one payment (Phase 94). The server picks the invoices, oldest
 * first; the order keeps the list, so the money goes to exactly those.
 */
export async function startOverduePayment(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  input: Start & { enrollmentId: string },
): Promise<StartedPayment> {
  const who = await payFor(db, context, gateway, input.studentId);
  const fees = await getMyChildFees(db, context, who.child.studentId);
  const account = fees?.enrollments.find(
    (e) => e.enrollmentId === input.enrollmentId,
  );
  if (!account) throw new OnlinePaymentError("not_found");
  return start(
    db,
    context,
    gateway,
    who,
    account.overdueInvoices.map((i) => i.invoiceId),
  );
}

/** One order for these invoices of one fee account, already checked to be this child's. */
async function start(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  { child, guardianId }: Awaited<ReturnType<typeof payFor>>,
  invoiceIds: string[],
): Promise<StartedPayment> {
  const owing: Owed[] = [];
  for (const id of invoiceIds) {
    const owed = await invoiceOutstanding(db, context.tenantId, id);
    if (owed && owed.outstandingPaise > 0) owing.push(owed);
  }
  const [first, ...others] = owing;
  if (!first) throw new OnlinePaymentError("not_payable");
  const amountPaise = addPaise(...owing.map((o) => o.outstandingPaise));
  const alsoInvoiceIds = others.map((o) => o.invoiceId);
  const base = {
    amountPaise,
    publicKey: gateway.publicKey!,
    gateway: gateway.kind as "mock" | "razorpay",
    mode: gateway.mode,
    invoiceNumber: others.length
      ? `${first.invoiceNumber} +${others.length}`
      : first.invoiceNumber,
    studentName: child.fullName,
  };
  // The same parent, invoices and amount, an order still fresh: use it again (a reload never makes a second order).
  const [open] = await db
    .select({ id: pi.id, orderId: pi.providerOrderId })
    .from(pi)
    .where(
      and(
        eq(pi.tenantId, context.tenantId),
        eq(pi.invoiceId, first.invoiceId),
        eq(pi.alsoInvoiceIds, alsoInvoiceIds),
        eq(pi.createdByUserId, context.userId),
        eq(pi.provider, base.gateway),
        eq(pi.status, "created"),
        eq(pi.amountPaise, amountPaise),
        gt(pi.expiresAt, sql`now() + interval '5 minutes'`),
      ),
    )
    .limit(1);
  if (open) return { ...base, intentId: open.id, orderId: open.orderId };
  const intentId = randomUUID();
  const order = await gateway.createOrder({ amountPaise, receipt: intentId });
  if (!order.ok) throw new OnlinePaymentError("gateway");
  await db.transaction(async (tx) => {
    await tx.insert(pi).values({
      id: intentId,
      tenantId: context.tenantId,
      invoiceId: first.invoiceId,
      alsoInvoiceIds,
      feeAccountId: first.feeAccountId,
      branchId: first.branchId,
      studentId: child.studentId,
      guardianId,
      createdByUserId: context.userId,
      provider: base.gateway,
      mode: gateway.mode,
      providerOrderId: order.value.orderId,
      amountPaise,
      expiresAt: sql`now() + make_interval(mins => ${INTENT_MINUTES})`,
    });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "payment_intent.created",
      resourceType: "fee_invoice",
      resourceId: first.invoiceId,
      newValues: {
        intentId,
        amountPaise,
        mode: gateway.mode,
        ...(others.length ? { alsoInvoiceIds } : {}),
      },
      requestId: context.requestId ?? null,
    });
  });
  return { ...base, intentId, orderId: order.value.orderId };
}

export type ConfirmResult =
  | { status: "paid"; paymentId: string }
  | { status: "processing" | "failed" | "review" };

/**
 * What the checkout handed back. The signature proves it came from the gateway for this order; the gateway's own
 * record of the payment (status, order, amount) decides whether money is recorded. Not yet captured: the webhook
 * records it when it is.
 */
export async function confirmOnlinePayment(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  input: { orderId: string; paymentId: string; signature: string },
): Promise<ConfirmResult> {
  assertCan(context, "portal.parent.access");
  if (gateway.kind === "off") throw new OnlinePaymentError("off");
  const [intent] = await db
    .select({ id: pi.id, amountPaise: pi.amountPaise })
    .from(pi)
    .where(
      and(
        eq(pi.tenantId, context.tenantId),
        eq(pi.provider, gateway.kind),
        eq(pi.providerOrderId, input.orderId),
        eq(pi.createdByUserId, context.userId),
      ),
    );
  if (!intent) throw new OnlinePaymentError("not_found");
  if (!gateway.checkoutSignatureValid(input))
    throw new OnlinePaymentError("signature");
  const payment = await gateway.fetchPayment(input.paymentId);
  if (!payment.ok) return { status: "processing" };
  if (payment.value.orderId !== input.orderId)
    throw new OnlinePaymentError("signature");
  if (payment.value.status === "failed") return { status: "failed" };
  if (
    payment.value.status !== "captured" &&
    payment.value.status !== "refunded"
  )
    return { status: "processing" };
  const settled = await settleCapturedPayment(db, {
    tenantId: context.tenantId,
    provider: gateway.kind,
    orderId: input.orderId,
    providerPaymentId: payment.value.paymentId,
    amountPaise: payment.value.amountPaise,
  });
  if (!settled) throw new OnlinePaymentError("not_found");
  return settled.outcome === "applied"
    ? { status: "paid", paymentId: settled.paymentId }
    : { status: "review" };
}

export { OnlinePaymentError };
