import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { PaymentGateway } from "@/integrations/payments/types";
import type {
  SendResult,
  WhatsAppProvider,
} from "@/integrations/whatsapp/types";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import {
  insertRecharge,
  MAINTENANCE_FEE_PAISE,
  maintenanceStatusOn,
  rechargePricePaise,
} from "./index";

/**
 * Online payment of the Institute OS recharge and the WhatsApp reminder before it ends (Phase 57.1 later items,
 * ADR-0084).
 *
 * Payment: the owner picks the months, the server fixes the amount and opens an order on the provider's gateway. The
 * recharge is made only when the gateway's own record says the order's payment is captured for exactly that amount,
 * from the checkout's return or from the signed webhook, whichever comes first; the order row is locked, so it is
 * made once. Card and UPI details never reach this server.
 */
const mo = schema.maintenanceOrders;

export class RechargePaymentError extends Error {
  constructor(
    readonly code: "off" | "months" | "not_found" | "signature" | "gateway",
  ) {
    super(
      {
        off: "Online payment of the recharge is not set up. Pay by UPI as shown on this page.",
        months: "Choose 1 to 12 months.",
        not_found:
          "This payment was not found. Refresh the page and try again.",
        signature:
          "The payment could not be checked. If money was taken, it is recorded within a few minutes.",
        gateway: "The payment service did not answer. Try again in a minute.",
      }[code],
    );
    this.name = "RechargePaymentError";
  }
}

export type StartedRecharge = {
  orderId: string;
  amountPaise: number;
  months: number;
  publicKey: string;
  gateway: "mock" | "razorpay";
  mode: "test" | "live";
};

export async function startRechargePayment(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  input: { months: number },
): Promise<StartedRecharge> {
  assertCanAcrossAllBranches(context, "maintenance.view");
  if (gateway.kind === "off" || !gateway.publicKey)
    throw new RechargePaymentError("off");
  const months = Number(input.months);
  if (!Number.isInteger(months) || months < 1 || months > 12)
    throw new RechargePaymentError("months");
  const amountPaise = rechargePricePaise(months);
  const order = await gateway.createOrder({
    amountPaise,
    receipt: `recharge-${months}m-${Date.now()}`.slice(0, 40),
  });
  if (!order.ok) throw new RechargePaymentError("gateway");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(mo)
      .values({
        tenantId: context.tenantId,
        months,
        monthlyPaise: MAINTENANCE_FEE_PAISE,
        amountPaise,
        provider: gateway.kind,
        providerOrderId: order.value.orderId,
        createdByUserId: context.userId,
      })
      .returning({ id: mo.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "maintenance.payment_started",
      resourceType: "maintenance_order",
      resourceId: row!.id,
      newValues: { months, amountPaise },
    });
  });
  return {
    orderId: order.value.orderId,
    amountPaise,
    months,
    publicKey: gateway.publicKey,
    gateway: gateway.kind,
    mode: gateway.mode,
  };
}

export type RechargePaymentOutcome =
  | { status: "paid"; endsOn: string }
  | { status: "processing" | "failed" | "review" };

/**
 * Applies a captured payment to its order: makes the recharge (paid, reference = the gateway's payment id) once.
 * A wrong amount marks the order for review and makes nothing. Returns null for an unknown order.
 */
export async function applyRechargePayment(
  db: Database,
  input: {
    provider: "mock" | "razorpay";
    orderId: string;
    paymentId: string;
    amountPaise: number;
  },
): Promise<RechargePaymentOutcome | null> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(mo)
      .where(
        and(
          eq(mo.provider, input.provider),
          eq(mo.providerOrderId, input.orderId),
        ),
      )
      .for("update");
    if (!order) return null;
    if (order.status === "paid") {
      const [r] = await tx
        .select({ endsOn: schema.maintenanceRecharges.endsOn })
        .from(schema.maintenanceRecharges)
        .where(eq(schema.maintenanceRecharges.id, order.rechargeId!));
      return { status: "paid", endsOn: r!.endsOn };
    }
    if (order.status === "review") return { status: "review" };
    if (input.amountPaise !== order.amountPaise) {
      await settle(tx, order, "review", input.paymentId, null);
      return { status: "review" };
    }
    const today = await institutionToday(tx, order.tenantId);
    const { recharge } = await insertRecharge(
      tx,
      { tenantId: order.tenantId, months: order.months, kind: "paid" },
      {
        months: order.months,
        kind: "paid",
        paidOn: today,
        reference: input.paymentId,
        note: "Paid online",
        monthlyPaise: order.monthlyPaise,
      },
    );
    await settle(tx, order, "paid", input.paymentId, recharge.id);
    return { status: "paid", endsOn: recharge.endsOn };
  });
}

async function settle(
  tx: DbTransaction,
  order: typeof mo.$inferSelect,
  status: "paid" | "failed" | "review",
  paymentId: string | null,
  rechargeId: string | null,
) {
  await tx
    .update(mo)
    .set({
      status,
      providerPaymentId: paymentId,
      rechargeId,
      settledAt: sql`date_trunc('milliseconds', now())`,
    })
    .where(eq(mo.id, order.id));
  await writeAuditLog(tx, {
    tenantId: order.tenantId,
    actorUserId: null,
    source: "app",
    action: `maintenance.payment_${status}`,
    resourceType: "maintenance_order",
    resourceId: order.id,
    newValues: {
      months: order.months,
      amountPaise: order.amountPaise,
      rechargeId,
    },
  });
}

/** What the checkout handed back. The gateway's own record of the payment decides. */
export async function confirmRechargePayment(
  db: Database,
  context: AccessContext,
  gateway: PaymentGateway,
  input: { orderId: string; paymentId: string; signature: string },
): Promise<RechargePaymentOutcome> {
  assertCanAcrossAllBranches(context, "maintenance.view");
  if (gateway.kind === "off") throw new RechargePaymentError("off");
  const [order] = await db
    .select({ id: mo.id })
    .from(mo)
    .where(
      and(
        eq(mo.tenantId, context.tenantId),
        eq(mo.provider, gateway.kind),
        eq(mo.providerOrderId, input.orderId),
      ),
    );
  if (!order) throw new RechargePaymentError("not_found");
  if (!gateway.checkoutSignatureValid(input))
    throw new RechargePaymentError("signature");
  const payment = await gateway.fetchPayment(input.paymentId);
  if (!payment.ok) return { status: "processing" };
  if (payment.value.orderId !== input.orderId)
    throw new RechargePaymentError("signature");
  if (payment.value.status === "failed") return { status: "failed" };
  if (payment.value.status !== "captured") return { status: "processing" };
  const applied = await applyRechargePayment(db, {
    provider: gateway.kind,
    orderId: input.orderId,
    paymentId: payment.value.paymentId,
    amountPaise: payment.value.amountPaise,
  });
  if (!applied) throw new RechargePaymentError("not_found");
  return applied;
}

export type RechargeWebhookResult =
  | { status: "unauthorized" | "bad_request" }
  | { status: "ok"; outcome: string };

/** The provider gateway's webhook: signature over the raw body first, then the event. */
export async function handleRechargeWebhook(
  db: Database,
  gateway: PaymentGateway,
  raw: Uint8Array,
  signature: string | null,
  eventId: string | null,
): Promise<RechargeWebhookResult> {
  if (gateway.kind === "off" || !gateway.webhookSignatureValid(raw, signature))
    return { status: "unauthorized" };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { status: "bad_request" };
  }
  const event = gateway.parseWebhook(body, eventId);
  if (!event) return { status: "bad_request" };
  if (event.type === "payment.captured" || event.type === "order.paid") {
    const applied = await applyRechargePayment(db, {
      provider: gateway.kind,
      orderId: event.orderId,
      paymentId: event.paymentId,
      amountPaise: event.amountPaise,
    });
    return { status: "ok", outcome: applied?.status ?? "unknown_order" };
  }
  if (event.type === "payment.failed" && event.orderId) {
    await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(mo)
        .where(
          and(
            eq(mo.provider, gateway.kind),
            eq(mo.providerOrderId, event.orderId!),
          ),
        )
        .for("update");
      // A failed attempt closes the order only if nothing was paid on it; the owner can start again.
      if (order?.status === "created")
        await settle(tx, order, "failed", event.paymentId, null);
    });
    return { status: "ok", outcome: "failed" };
  }
  return { status: "ok", outcome: "ignored" };
}

/** Recent online orders of the institute, for the owner's page. */
export async function listRechargeOrders(db: Database, context: AccessContext) {
  assertCanAcrossAllBranches(context, "maintenance.view");
  return db
    .select({
      id: mo.id,
      months: mo.months,
      amountPaise: mo.amountPaise,
      status: mo.status,
      createdAt: mo.createdAt,
    })
    .from(mo)
    .where(eq(mo.tenantId, context.tenantId))
    .orderBy(sql`${mo.createdAt} desc`)
    .limit(10);
}

/* ------------------------------------------------------------------------------------------------------------------ */

/** Reminders go out only in the institute's daytime. */
const REMIND_FROM_HOUR = 9;
const REMIND_UNTIL_HOUR = 20;

const fmtDay = (day: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/** Pure: which reminder (if any) is due with `daysLeft` days left. Missed days still get one reminder per step. */
export function reminderStepFor(daysLeft: number | null): 7 | 1 | null {
  if (daysLeft === null) return null;
  if (daysLeft <= 1) return 1;
  if (daysLeft <= 7) return 7;
  return null;
}

export type ReminderScan = {
  sent: number;
  failed: number;
  noNumber: number;
};

/**
 * Cron: the WhatsApp reminder to the owner 7 days and 1 day before the recharge ends (once per step per end date,
 * daytime only). Not sent when no number is set (`npm run maintenance -- --owner-whatsapp`), or the recharge has
 * already ended (the page and the banner say so). A retryable failure is tried again on the next run.
 */
export async function sendRechargeReminders(
  db: Database,
  whatsapp: WhatsAppProvider,
  template: string,
  now: Date = new Date(),
): Promise<ReminderScan> {
  const result: ReminderScan = { sent: 0, failed: 0, noNumber: 0 };
  const rows = await db.execute<{
    tenant_id: string;
    name: string;
    valid_until: string;
    timezone: string | null;
    number: string | null;
  }>(sql`
    select t.id as tenant_id, t.name, max(r.ends_on)::text as valid_until, ts.timezone,
      c.whatsapp_number as number
    from tenants t
    join maintenance_recharges r on r.tenant_id = t.id and r.status = 'active'
    left join tenant_settings ts on ts.tenant_id = t.id
    left join maintenance_contacts c on c.tenant_id = t.id
    where t.status = 'active' and t.archived_at is null
    group by t.id, t.name, ts.timezone, c.whatsapp_number`);
  for (const row of rows.rows) {
    const timezone = row.timezone ?? "Asia/Kolkata";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? "";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    const hour = Number(part("hour"));
    if (hour < REMIND_FROM_HOUR || hour >= REMIND_UNTIL_HOUR) continue;
    const status = maintenanceStatusOn(row.valid_until, today);
    const step = reminderStepFor(status.daysLeft);
    if (!step) continue;
    const [done] = await db
      .select({ id: schema.maintenanceReminders.id })
      .from(schema.maintenanceReminders)
      .where(
        and(
          eq(schema.maintenanceReminders.tenantId, row.tenant_id),
          eq(schema.maintenanceReminders.endsOn, row.valid_until),
          eq(schema.maintenanceReminders.daysBefore, step),
        ),
      );
    if (done) continue;
    const to = row.number ? toWhatsAppNumber(row.number) : null;
    if (!to) {
      result.noNumber++;
      continue;
    }
    const sent: SendResult = await whatsapp.sendTemplate({
      to,
      template,
      language: "en",
      parameters: [row.name, fmtDay(row.valid_until), String(status.daysLeft)],
    });
    if (!sent.ok && sent.retryable) {
      result.failed++;
      continue;
    }
    await db
      .insert(schema.maintenanceReminders)
      .values({
        tenantId: row.tenant_id,
        endsOn: row.valid_until,
        daysBefore: step,
        status: sent.ok ? "sent" : "failed",
        providerMessageId: sent.ok ? sent.providerMessageId : null,
        errorCode: sent.ok ? null : sent.code,
      })
      .onConflictDoNothing();
    if (sent.ok) result.sent++;
    else result.failed++;
  }
  return result;
}
