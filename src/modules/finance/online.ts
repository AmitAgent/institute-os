import { and, desc, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  PaymentGateway,
  SettlementLine,
} from "@/integrations/payments/types";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { allocatePayment } from "./allocations";
import { constraintOf, FinanceNotFoundError } from "./errors";
import { recordPayment } from "./payments";

/**
 * Online fee payments (Phase 49, ADR-0057), the ERP side:
 *
 * - A gateway payment is recorded ONLY through `recordPayment` (method `online`, reference = the gateway's payment id,
 *   idempotency key = provider + payment id), so it gets the same receipt, WhatsApp message and audit as a payment at
 *   the counter; then allocated to the invoice it was for. The parent who paid is the recorded actor.
 * - Money that arrived is never dropped: a second payment on a paid order, or one of an unexpected amount, is still
 *   recorded (as an advance on the account) for staff to refund or allocate.
 * - Webhooks are verified (HMAC of the raw body) before anything is read, and applied once per event id, in the same
 *   transaction that records their effect.
 * - Refunds of online payments use the audited refund path; approval queues the gateway call (outbox row), sent and
 *   retried by `sendGatewayRefunds`.
 */
const pi = schema.paymentIntents;
const ge = schema.gatewayEvents;
const gr = schema.gatewayRefunds;

export const INTENT_MINUTES = 30;

export class OnlinePaymentError extends Error {
  constructor(
    readonly reason:
      "off" | "not_payable" | "gateway" | "signature" | "not_found" | "state",
  ) {
    super(
      {
        off: "Online payment is not available.",
        not_payable: "There is nothing left to pay here.",
        gateway:
          "The payment service did not answer. Nothing was charged; try again in a few minutes.",
        signature:
          "The payment could not be confirmed. If money was taken, it will be recorded within a few minutes.",
        not_found: "Payment not found.",
        state: "This was already done.",
      }[reason],
    );
    this.name = "OnlinePaymentError";
  }
}

/** What one invoice still owes (items minus live allocations and adjustments), or null if missing or cancelled. */
export async function invoiceOutstanding(
  db: DbExecutor,
  tenantId: string,
  invoiceId: string,
): Promise<{
  invoiceId: string;
  feeAccountId: string;
  branchId: string;
  invoiceNumber: string;
  outstandingPaise: number;
} | null> {
  // Plain SQL with table aliases: every subquery names the invoice it belongs to.
  const result = await db.execute<{
    invoice_id: string;
    fee_account_id: string;
    branch_id: string;
    invoice_number: string;
    cancelled: boolean;
    owed: string;
  }>(sql`
    select i.id as invoice_id, i.fee_account_id, i.branch_id, i.invoice_number,
      exists (select 1 from fee_invoice_cancellations c where c.tenant_id = i.tenant_id and c.invoice_id = i.id) as cancelled,
      ((select coalesce(sum(t.amount_paise), 0) from fee_invoice_items t where t.tenant_id = i.tenant_id and t.invoice_id = i.id)
        - (select coalesce(sum(a.amount_paise), 0) from payment_allocations a
            where a.tenant_id = i.tenant_id and a.invoice_id = i.id
              and not exists (select 1 from payment_allocation_reversals r where r.tenant_id = a.tenant_id and r.allocation_id = a.id))
        - (select coalesce(sum(d.amount_paise), 0) from fee_adjustments d
            where d.tenant_id = i.tenant_id and d.invoice_id = i.id and d.reversed_at is null))::text as owed
    from fee_invoices i
    where i.tenant_id = ${tenantId} and i.id = ${invoiceId}`);
  const raw = result.rows[0];
  const row = raw && {
    invoiceId: raw.invoice_id,
    feeAccountId: raw.fee_account_id,
    branchId: raw.branch_id,
    invoiceNumber: raw.invoice_number,
    cancelled: raw.cancelled,
    owed: raw.owed,
  };
  if (!row || row.cancelled) return null;
  return {
    invoiceId: row.invoiceId,
    feeAccountId: row.feeAccountId,
    branchId: row.branchId,
    invoiceNumber: row.invoiceNumber,
    outstandingPaise: Math.max(0, Number(row.owed)),
  };
}

type IntentRow = typeof pi.$inferSelect;

/** The parent who started the payment, acting only to record it: nothing else, and only in the invoice's branch. */
async function settlementActor(
  db: DbExecutor,
  intent: IntentRow,
): Promise<AccessContext> {
  const [membership] = await db
    .select({ id: schema.tenantMemberships.id })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, intent.tenantId),
        eq(schema.tenantMemberships.userId, intent.createdByUserId),
      ),
    );
  return {
    tenantId: intent.tenantId,
    userId: intent.createdByUserId,
    membershipId: membership?.id ?? "",
    permissions: new Set(["fees.collect"]),
    branchScope: { kind: "limited", branchIds: new Set([intent.branchId]) },
  };
}

export type SettleOutcome = "applied" | "duplicate_payment" | "amount_mismatch";

/**
 * Records money the gateway confirmed for an intent (captured), once. Runs inside the caller's transaction, which must
 * hold the intent's row lock. Returns what happened and our payment id.
 */
async function settleLocked(
  tx: DbExecutor,
  intent: IntentRow,
  providerPaymentId: string,
  amountPaise: number,
): Promise<{ outcome: SettleOutcome; paymentId: string }> {
  if (
    intent.status === "paid" &&
    intent.providerPaymentId === providerPaymentId
  )
    return { outcome: "applied", paymentId: intent.paymentId! };
  const actor = await settlementActor(tx, intent);
  const asDb = tx as unknown as Database;
  const { paymentId } = await recordPayment(
    asDb,
    actor,
    {
      feeAccountId: intent.feeAccountId,
      idempotencyKey: `gateway:${intent.provider}:${providerPaymentId}`,
      amount: amountPaise,
      method: "online",
      reference: providerPaymentId,
    },
    { fromGateway: true },
  );
  if (intent.status === "paid" || amountPaise !== intent.amountPaise) {
    // Money arrived that this intent did not ask for: kept on the account as an advance, for staff to refund or use.
    const outcome =
      intent.status === "paid" ? "duplicate_payment" : "amount_mismatch";
    await writeAuditLog(tx, {
      tenantId: intent.tenantId,
      actorUserId: intent.createdByUserId,
      source: "app",
      action: "payment.online_unexpected",
      resourceType: "payment",
      resourceId: paymentId,
      newValues: { intentId: intent.id, outcome, amountPaise },
    });
    return { outcome, paymentId };
  }
  const lines: { invoiceId: string; amount: number }[] = [];
  let left = amountPaise;
  for (const invoiceId of [intent.invoiceId, ...intent.alsoInvoiceIds]) {
    const owed = await invoiceOutstanding(tx, intent.tenantId, invoiceId);
    const amount = Math.min(owed?.outstandingPaise ?? 0, left);
    if (amount > 0) lines.push({ invoiceId, amount });
    left -= amount;
  }
  if (lines.length > 0) {
    try {
      await allocatePayment(asDb, actor, {
        paymentId,
        idempotencyKey: `gateway-alloc:${providerPaymentId}`,
        lines,
      });
    } catch {
      // The invoice changed meanwhile (cancelled or paid at the counter): the money stays as an advance.
    }
  }
  await tx
    .update(pi)
    .set({
      status: "paid",
      providerPaymentId,
      paymentId,
      paidAt: new Date(),
    })
    .where(and(eq(pi.tenantId, intent.tenantId), eq(pi.id, intent.id)));
  return { outcome: "applied", paymentId };
}

async function lockIntentByOrder(
  tx: DbExecutor,
  tenantId: string,
  provider: string,
  orderId: string,
): Promise<IntentRow | null> {
  const [row] = await tx
    .select()
    .from(pi)
    .where(
      and(
        eq(pi.tenantId, tenantId),
        eq(pi.provider, provider as IntentRow["provider"]),
        eq(pi.providerOrderId, orderId),
      ),
    )
    .for("update");
  return row ?? null;
}

/**
 * The checkout's result, after its signature and the gateway's own record were checked by the caller (parent portal):
 * records the payment if the gateway says it is captured.
 */
export async function settleCapturedPayment(
  db: Database,
  input: {
    tenantId: string;
    provider: string;
    orderId: string;
    providerPaymentId: string;
    amountPaise: number;
  },
): Promise<{ outcome: SettleOutcome; paymentId: string } | null> {
  return db.transaction(async (tx) => {
    const intent = await lockIntentByOrder(
      tx,
      input.tenantId,
      input.provider,
      input.orderId,
    );
    if (!intent) return null;
    return settleLocked(tx, intent, input.providerPaymentId, input.amountPaise);
  });
}

export type WebhookResult =
  | { status: "unauthorized" }
  | { status: "bad_request" }
  | { status: "ok"; outcome: string };

/**
 * A gateway webhook call (raw body as received) for ONE institute, signed with that institute's webhook secret. Verified
 * first; applied once per event id. An order or refund of any other institute is never touched (ADR-0091).
 */
export async function handleGatewayWebhook(
  db: Database,
  tenantId: string,
  gateway: PaymentGateway,
  raw: Uint8Array,
  signature: string | null,
  eventIdHeader: string | null,
): Promise<WebhookResult> {
  if (gateway.kind === "off" || !gateway.webhookSignatureValid(raw, signature))
    return { status: "unauthorized" };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { status: "bad_request" };
  }
  const event = gateway.parseWebhook(body, eventIdHeader);
  if (!event) return { status: "ok", outcome: "ignored" };
  const provider = gateway.kind;
  try {
    return await db.transaction(async (tx) => {
      const [seen] = await tx
        .select({ id: ge.id })
        .from(ge)
        .where(
          and(
            eq(ge.tenantId, tenantId),
            eq(ge.provider, provider),
            eq(ge.eventId, event.eventId),
          ),
        );
      if (seen) return { status: "ok" as const, outcome: "duplicate_event" };
      let outcome = "ignored";
      let orderId: string | null = null;
      let paymentId: string | null = null;
      if (event.type === "payment.captured" || event.type === "order.paid") {
        orderId = event.orderId;
        paymentId = event.paymentId;
        const intent = await lockIntentByOrder(
          tx,
          tenantId,
          provider,
          event.orderId,
        );
        if (!intent) outcome = "unmatched";
        else {
          outcome = (
            await settleLocked(tx, intent, event.paymentId, event.amountPaise)
          ).outcome;
        }
      } else if (event.type === "payment.failed") {
        orderId = event.orderId;
        paymentId = event.paymentId;
        const intent = event.orderId
          ? await lockIntentByOrder(tx, tenantId, provider, event.orderId)
          : null;
        if (!intent) outcome = "unmatched";
        else {
          if (intent.status === "created")
            await tx
              .update(pi)
              .set({ lastFailureCode: event.code })
              .where(eq(pi.id, intent.id));
          outcome = "failure_noted";
        }
      } else if (
        event.type === "refund.processed" ||
        event.type === "refund.failed"
      ) {
        paymentId = event.paymentId;
        const [row] = await tx
          .select()
          .from(gr)
          .where(
            and(
              eq(gr.tenantId, tenantId),
              eq(gr.provider, provider),
              eq(gr.providerRefundId, event.refundId),
            ),
          )
          .for("update");
        if (!row) outcome = "unmatched";
        else {
          const next =
            event.type === "refund.processed" ? "processed" : "failed";
          if (row.status === "sent")
            await tx
              .update(gr)
              .set({
                status: next,
                lastErrorCode:
                  next === "failed" ? "gateway_refund_failed" : null,
              })
              .where(eq(gr.id, row.id));
          outcome = "refund_updated";
        }
      }
      await tx.insert(ge).values({
        provider,
        eventId: event.eventId,
        eventType: event.type === "other" ? event.name : event.type,
        tenantId,
        providerOrderId: orderId,
        providerPaymentId: paymentId,
        outcome,
      });
      return { status: "ok" as const, outcome };
    });
  } catch (error) {
    // Two deliveries of the same event at once: the other one applied it.
    if (constraintOf(error) === "gateway_events_event_key")
      return { status: "ok", outcome: "duplicate_event" };
    throw error;
  }
}

/** Called in the refund approval's transaction: an approved ONLINE refund is queued for the gateway. */
export async function queueGatewayRefundTx(
  tx: DbExecutor,
  refund: {
    tenantId: string;
    refundId: string;
    paymentId: string;
    amountPaise: number;
    reference: string;
  },
): Promise<void> {
  // Every online payment is recorded with the key `gateway:<provider>:<payment id>` (settleLocked), so the gateway
  // it came through is known even for money that arrived without an intent of its own.
  const [payment] = await tx
    .select({ key: schema.payments.idempotencyKey })
    .from(schema.payments)
    .where(
      and(
        eq(schema.payments.tenantId, refund.tenantId),
        eq(schema.payments.id, refund.paymentId),
      ),
    );
  const provider = /^gateway:(mock|razorpay):/.exec(payment?.key ?? "")?.[1] as
    "mock" | "razorpay" | undefined;
  if (!provider) throw new FinanceNotFoundError("payment");
  await tx.insert(gr).values({
    tenantId: refund.tenantId,
    refundId: refund.refundId,
    provider,
    providerPaymentId: refund.reference,
    amountPaise: refund.amountPaise,
  });
}

const MAX_REFUND_ATTEMPTS = 5;

/**
 * Sends approved online refunds to the gateway (cron, and right after approval). Each row is claimed as `sending` in
 * its own committed step before the call, so two workers never send the same refund; a call that never returns leaves
 * it `sending` for a person to check on the gateway before trying again.
 */
export async function sendGatewayRefunds(
  db: Database,
  gateway: PaymentGateway,
  filter: { tenantId?: string; refundId?: string; limit?: number } = {},
): Promise<{ sent: number; failed: number; retry: number }> {
  const result = { sent: 0, failed: 0, retry: 0 };
  if (gateway.kind === "off") return result;
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(gr)
      .where(
        and(
          eq(gr.status, "pending"),
          eq(gr.provider, gateway.kind as "mock" | "razorpay"),
          filter.tenantId ? eq(gr.tenantId, filter.tenantId) : undefined,
          filter.refundId ? eq(gr.refundId, filter.refundId) : undefined,
        ),
      )
      .orderBy(gr.createdAt)
      .limit(filter.limit ?? 10)
      .for("update", { skipLocked: true });
    for (const row of rows)
      await tx
        .update(gr)
        .set({ status: "sending", attempts: row.attempts + 1 })
        .where(eq(gr.id, row.id));
    return rows;
  });
  for (const row of claimed) {
    const r = await gateway.refund({
      paymentId: row.providerPaymentId,
      amountPaise: row.amountPaise,
      receipt: row.refundId,
    });
    await db.transaction(async (tx) => {
      if (r.ok) {
        await tx
          .update(gr)
          .set({
            status: "sent",
            providerRefundId: r.value.refundId,
            lastErrorCode: null,
          })
          .where(eq(gr.id, row.id));
        result.sent++;
      } else {
        const giveUp = !r.retryable || row.attempts + 1 >= MAX_REFUND_ATTEMPTS;
        await tx
          .update(gr)
          .set({
            status: giveUp ? "failed" : "pending",
            lastErrorCode: /^[a-z0-9_]{1,60}$/.test(r.code)
              ? r.code
              : "gateway_error",
          })
          .where(eq(gr.id, row.id));
        if (giveUp) result.failed++;
        else result.retry++;
      }
      await writeAuditLog(tx, {
        tenantId: row.tenantId,
        actorUserId: null,
        source: "script",
        action: r.ok ? "refund.sent_to_gateway" : "refund.gateway_failed",
        resourceType: "fee_refund",
        resourceId: row.refundId,
        newValues: r.ok
          ? { amountPaise: row.amountPaise }
          : { code: r.ok ? null : r.code },
      });
    });
  }
  return result;
}

/** Cron: every institute's waiting refunds, each through that institute's own gateway (ADR-0091). */
export async function sendAllGatewayRefunds(
  db: Database,
  gatewayFor: (db: Database, tenantId: string) => Promise<PaymentGateway>,
  limitPerInstitute = 10,
): Promise<{ sent: number; failed: number; retry: number }> {
  const total = { sent: 0, failed: 0, retry: 0 };
  const waiting = await db
    .selectDistinct({ tenantId: gr.tenantId })
    .from(gr)
    .where(eq(gr.status, "pending"));
  for (const { tenantId } of waiting) {
    const done = await sendGatewayRefunds(db, await gatewayFor(db, tenantId), {
      tenantId,
      limit: limitPerInstitute,
    });
    total.sent += done.sent;
    total.failed += done.failed;
    total.retry += done.retry;
  }
  return total;
}

/**
 * Staff put a failed gateway refund back in the queue, or (after checking the gateway's dashboard) say that a refund
 * stuck in `sending` was not sent. Needs `fees.refund_approve`. Audited.
 */
export async function requeueGatewayRefund(
  db: Database,
  context: AccessContext,
  refundId: string,
): Promise<void> {
  assertCan(context, "fees.refund_approve");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: gr.id,
        status: gr.status,
        branchId: schema.feeRefunds.branchId,
      })
      .from(gr)
      .innerJoin(
        schema.feeRefunds,
        and(
          eq(schema.feeRefunds.tenantId, gr.tenantId),
          eq(schema.feeRefunds.id, gr.refundId),
        ),
      )
      .where(and(eq(gr.tenantId, context.tenantId), eq(gr.refundId, refundId)))
      .for("update", { of: gr });
    if (!row) throw new FinanceNotFoundError("payment");
    if (row.status !== "failed" && row.status !== "sending")
      throw new OnlinePaymentError("state");
    await tx.update(gr).set({ status: "pending" }).where(eq(gr.id, row.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "refund.gateway_requeued",
      resourceType: "fee_refund",
      resourceId: refundId,
      previousValues: { status: row.status },
      requestId: context.requestId ?? null,
    });
  });
}

export type OnlineIntentView = {
  id: string;
  studentName: string;
  invoiceNumber: string;
  amountPaise: number;
  status: "created" | "paid" | "expired";
  mode: "test" | "live";
  providerPaymentId: string | null;
  paymentId: string | null;
  lastFailureCode: string | null;
  createdAt: Date;
  paidAt: Date | null;
};
export type GatewayRefundView = {
  refundId: string;
  paymentId: string;
  studentName: string;
  amountPaise: number;
  status: string;
  attempts: number;
  lastErrorCode: string | null;
  providerRefundId: string | null;
  createdAt: Date;
};

/** Online payment attempts and gateway refunds in the person's branches, newest first (`fees.read`). */
export async function listOnlineActivity(
  db: Database,
  context: AccessContext,
): Promise<{ intents: OnlineIntentView[]; refunds: GatewayRefundView[] }> {
  assertCan(context, "fees.read");
  const scope = context.branchScope;
  const branchFilter = (column: ReturnType<typeof sql>) =>
    scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`false`
        : sql`${column} in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  const intents = await db.execute<Record<string, unknown>>(sql`
    select i.id, s.full_name,
      f.invoice_number || case when cardinality(i.also_invoice_ids) > 0
        then ' +' || cardinality(i.also_invoice_ids) else '' end as invoice_number, i.amount_paise, i.status, i.mode, i.provider_payment_id, i.payment_id,
      i.last_failure_code, i.created_at, i.paid_at, (i.status = 'created' and i.expires_at < now()) as expired
    from payment_intents i
    join students s on s.tenant_id = i.tenant_id and s.id = i.student_id
    join fee_invoices f on f.tenant_id = i.tenant_id and f.id = i.invoice_id
    where i.tenant_id = ${context.tenantId} and ${branchFilter(sql`i.branch_id`)}
    order by i.created_at desc limit 100`);
  const refunds = await db.execute<Record<string, unknown>>(sql`
    select g.refund_id, r.payment_id, s.full_name, g.amount_paise, g.status, g.attempts, g.last_error_code,
      g.provider_refund_id, g.created_at
    from gateway_refunds g
    join fee_refunds r on r.tenant_id = g.tenant_id and r.id = g.refund_id
    join payments p on p.tenant_id = r.tenant_id and p.id = r.payment_id
    join students s on s.tenant_id = p.tenant_id and s.id = p.student_id
    where g.tenant_id = ${context.tenantId} and ${branchFilter(sql`r.branch_id`)}
    order by g.created_at desc limit 100`);
  return {
    intents: intents.rows.map((r) => ({
      id: r.id as string,
      studentName: r.full_name as string,
      invoiceNumber: r.invoice_number as string,
      amountPaise: Number(r.amount_paise),
      status: r.expired ? "expired" : (r.status as "created" | "paid"),
      mode: r.mode as "test" | "live",
      providerPaymentId: (r.provider_payment_id as string | null) ?? null,
      paymentId: (r.payment_id as string | null) ?? null,
      lastFailureCode: (r.last_failure_code as string | null) ?? null,
      createdAt: new Date(r.created_at as string),
      paidAt: r.paid_at ? new Date(r.paid_at as string) : null,
    })),
    refunds: refunds.rows.map((r) => ({
      refundId: r.refund_id as string,
      paymentId: r.payment_id as string,
      studentName: r.full_name as string,
      amountPaise: Number(r.amount_paise),
      status: r.status as string,
      attempts: Number(r.attempts),
      lastErrorCode: (r.last_error_code as string | null) ?? null,
      providerRefundId: (r.provider_refund_id as string | null) ?? null,
      createdAt: new Date(r.created_at as string),
    })),
  };
}

export type SettlementRow = {
  paymentId: string;
  providerPaymentId: string;
  studentName: string;
  receivedOn: string;
  amountPaise: number;
  reversed: boolean;
  settlement: {
    settlementId: string | null;
    settledOn: string | null;
    feePaise: number;
    taxPaise: number;
    amountPaise: number;
  } | null;
};
export type SettlementReport = {
  month: string;
  rows: SettlementRow[];
  totals: {
    receivedPaise: number;
    settledPaise: number;
    feesPaise: number;
    notSettled: number;
    amountDifferences: number;
  };
  /** Settled payments the gateway reports that no institute here started: counted, never shown. */
  unknownToUs: number;
  gatewayError: string | null;
};

/**
 * Settlement reconciliation for a month (`fees.read`, every branch): each online payment received in the month next to
 * the gateway's settlement line for it (bank date, fee, tax), so the bank statement can be matched. Payments the gateway
 * settled that belong to another institute on the same gateway account are left out; ones nobody here started are
 * only counted.
 */
export async function onlineSettlementReport(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  month: string,
): Promise<SettlementReport> {
  assertCanAcrossAllBranches(context, "fees.read");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new FinanceNotFoundError("payment");
  const ours = await db.execute<Record<string, unknown>>(sql`
    select p.id, p.reference, s.full_name, p.received_on::text as received_on, p.amount_paise,
      exists (select 1 from payment_reversals v where v.tenant_id = p.tenant_id and v.payment_id = p.id) as reversed
    from payments p
    join students s on s.tenant_id = p.tenant_id and s.id = p.student_id
    where p.tenant_id = ${context.tenantId} and p.method = 'online'
      and to_char(p.received_on, 'YYYY-MM') = ${month}
    order by p.received_on, p.created_at`);
  const lines = await gateway.settlements(month);
  const settled = new Map<string, SettlementLine>();
  let unknownToUs = 0;
  if (lines.ok) {
    const paymentLines = lines.value.filter(
      (l) => l.kind === "payment" && l.paymentId,
    );
    const known = new Map<string, string>();
    if (paymentLines.length) {
      const rows = await db.execute<{
        provider_payment_id: string;
        tenant_id: string;
      }>(sql`
        select provider_payment_id, tenant_id from payment_intents
        where provider = ${gateway.kind} and provider_payment_id in (${sql.join(
          paymentLines.map((l) => sql`${l.paymentId}`),
          sql`, `,
        )})`);
      for (const r of rows.rows) known.set(r.provider_payment_id, r.tenant_id);
      const ourReferences = new Set(
        ours.rows.map((r) => r.reference as string),
      );
      for (const l of paymentLines) {
        const owner = known.get(l.paymentId!);
        if (owner === context.tenantId || ourReferences.has(l.paymentId!))
          settled.set(l.paymentId!, l);
        else if (!owner) unknownToUs++;
      }
    }
  }
  const rows: SettlementRow[] = ours.rows.map((r) => {
    const line = settled.get(r.reference as string);
    return {
      paymentId: r.id as string,
      providerPaymentId: r.reference as string,
      studentName: r.full_name as string,
      receivedOn: r.received_on as string,
      amountPaise: Number(r.amount_paise),
      reversed: Boolean(r.reversed),
      settlement: line
        ? {
            settlementId: line.settlementId,
            settledOn: line.settledOn,
            feePaise: line.feePaise,
            taxPaise: line.taxPaise,
            amountPaise: line.amountPaise,
          }
        : null,
    };
  });
  return {
    month,
    rows,
    totals: {
      receivedPaise: rows.reduce((n, r) => n + r.amountPaise, 0),
      settledPaise: rows.reduce(
        (n, r) => n + (r.settlement?.amountPaise ?? 0),
        0,
      ),
      feesPaise: rows.reduce(
        (n, r) =>
          n +
          (r.settlement ? r.settlement.feePaise + r.settlement.taxPaise : 0),
        0,
      ),
      notSettled: rows.filter((r) => !r.settlement).length,
      amountDifferences: rows.filter(
        (r) => r.settlement && r.settlement.amountPaise !== r.amountPaise,
      ).length,
    },
    unknownToUs,
    gatewayError: lines.ok ? null : lines.code,
  };
}

/** Newest intents first, for tests and support. */
export async function intentsForInvoice(
  db: DbExecutor,
  tenantId: string,
  invoiceId: string,
) {
  return db
    .select()
    .from(pi)
    .where(and(eq(pi.tenantId, tenantId), eq(pi.invoiceId, invoiceId)))
    .orderBy(desc(pi.createdAt));
}
