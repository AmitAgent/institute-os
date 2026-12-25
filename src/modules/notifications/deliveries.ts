import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { DeliveryStatus } from "@/lib/db/schema/notifications";
import { enqueueJob } from "@/jobs/runner";
import { writeAuditLog } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Delivery status, resend and usage (Phase 25B.2, ADR-0032).
 *
 * The provider's webhook moves a delivery forward only (queued → sent → delivered → read, or failed); an update for an
 * unknown message id, or one that would move it back, is ignored rather than refused, because providers resend and
 * reorder updates. The database trigger is the last word on order. Nothing here reads or stores a phone number or a
 * message body.
 */
const dl = schema.notificationDeliveries;
const jobs = schema.notificationJobs;

export type ProviderStatus = "sent" | "delivered" | "read" | "failed";

/** Which current states each provider update may move a delivery from. */
const FORWARD_FROM: Record<ProviderStatus, DeliveryStatus[]> = {
  sent: ["queued"],
  delivered: ["queued", "sent"],
  read: ["queued", "sent", "delivered"],
  failed: ["queued", "sent"],
};

export type StatusUpdate = {
  providerMessageId: string;
  status: ProviderStatus;
  at: Date;
  /** Provider error code, only for `failed`. */
  errorCode?: string | null;
};

const metaStatus = z.object({
  id: z.string().min(1).max(200),
  status: z.string(),
  timestamp: z.string().regex(/^\d{1,12}$/),
  errors: z
    .array(z.object({ code: z.union([z.number(), z.string()]) }).loose())
    .optional(),
});

/**
 * Status updates from a WhatsApp Cloud API webhook body (`entry[].changes[].value.statuses[]`). Anything else in the
 * body (incoming messages, unknown statuses, malformed entries) is skipped.
 */
export function parseStatusUpdates(body: unknown): StatusUpdate[] {
  const updates: StatusUpdate[] = [];
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return updates;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const statuses = (change as { value?: { statuses?: unknown } })?.value
        ?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const raw of statuses) {
        const parsed = metaStatus.safeParse(raw);
        if (!parsed.success) continue;
        const status = parsed.data.status;
        if (!(status in FORWARD_FROM)) continue;
        const code = parsed.data.errors?.[0]?.code;
        updates.push({
          providerMessageId: parsed.data.id,
          status: status as ProviderStatus,
          at: new Date(Number(parsed.data.timestamp) * 1000),
          errorCode:
            status === "failed"
              ? code !== undefined && /^[0-9a-z_]{1,40}$/i.test(String(code))
                ? `provider_${String(code).toLowerCase()}`
                : "provider_failed"
              : null,
        });
      }
    }
  }
  return updates;
}

/** Applies one update. Returns whether a delivery moved. */
export async function applyStatusUpdate(
  db: Database,
  tenantId: string,
  update: StatusUpdate,
): Promise<boolean> {
  const at = update.at;
  const values: Partial<typeof dl.$inferInsert> = { status: update.status };
  if (update.status === "sent") values.sentAt = at;
  if (update.status === "delivered") values.deliveredAt = at;
  if (update.status === "read") values.readAt = at;
  if (update.status === "failed") {
    values.failedAt = at;
    values.errorCode = update.errorCode ?? "provider_failed";
  }
  const moved = await db
    .update(dl)
    .set(values)
    .where(
      and(
        // Only this institute's messages: the call was signed with its secret (ADR-0091).
        eq(dl.tenantId, tenantId),
        eq(dl.providerMessageId, update.providerMessageId),
        inArray(dl.status, FORWARD_FROM[update.status]),
      ),
    )
    .returning({ id: dl.id });
  return moved.length > 0;
}

export async function applyStatusUpdates(
  db: Database,
  tenantId: string,
  updates: StatusUpdate[],
): Promise<{ applied: number; ignored: number }> {
  let applied = 0;
  // Oldest first, so "delivered" then "read" in one body both land.
  for (const update of [...updates].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  )) {
    if (await applyStatusUpdate(db, tenantId, update)) applied += 1;
  }
  return { applied, ignored: updates.length - applied };
}

// ------------------------------------------------------------------ reads

async function visiblePayment(
  db: Database,
  context: AccessContext,
  paymentId: string,
) {
  if (!z.uuid().safeParse(paymentId).success) return null;
  const p = schema.payments;
  const [payment] = await db
    .select({ id: p.id, branchId: p.branchId })
    .from(p)
    .where(and(eq(p.tenantId, context.tenantId), eq(p.id, paymentId)));
  if (!payment || !canAccessBranch(context, payment.branchId)) return null;
  return payment;
}

export type PaymentDelivery = {
  id: string;
  guardianName: string;
  status: DeliveryStatus;
  errorCode: string | null;
  attempts: number;
  createdAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  failedAt: Date | null;
  resend: boolean;
};

/** A payment's receipt messages, newest first. Same visibility as the payment (`fees.read`, its branch). */
export async function listPaymentDeliveries(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<PaymentDelivery[]> {
  assertCan(context, "fees.read");
  const payment = await visiblePayment(db, context, paymentId);
  if (!payment) return [];
  const g = schema.guardians;
  const rows = await db
    .select({
      id: dl.id,
      guardianName: g.fullName,
      status: dl.status,
      errorCode: dl.errorCode,
      attempts: dl.attempts,
      createdAt: dl.createdAt,
      sentAt: dl.sentAt,
      deliveredAt: dl.deliveredAt,
      readAt: dl.readAt,
      failedAt: dl.failedAt,
      key: jobs.idempotencyKey,
    })
    .from(dl)
    .innerJoin(g, and(eq(g.tenantId, dl.tenantId), eq(g.id, dl.guardianId)))
    .innerJoin(jobs, and(eq(jobs.tenantId, dl.tenantId), eq(jobs.id, dl.jobId)))
    .where(
      and(
        eq(dl.tenantId, context.tenantId),
        eq(dl.resourceType, "payment"),
        eq(dl.resourceId, payment.id),
      ),
    )
    .orderBy(desc(dl.createdAt), g.fullName);
  return rows.map(({ key, ...row }) => ({
    ...row,
    resend: key.startsWith("resend:"),
  }));
}

/** The latest receipt job for a payment, for "sending…" and "could not send" notes. */
export async function latestReceiptJob(
  db: Database,
  context: AccessContext,
  paymentId: string,
) {
  assertCan(context, "fees.read");
  const payment = await visiblePayment(db, context, paymentId);
  if (!payment) return null;
  const [job] = await db
    .select({
      status: jobs.status,
      lastErrorCode: jobs.lastErrorCode,
      nextRunAt: jobs.nextRunAt,
    })
    .from(jobs)
    .where(
      and(
        eq(jobs.tenantId, context.tenantId),
        eq(jobs.event, "receipt"),
        eq(jobs.resourceType, "payment"),
        eq(jobs.resourceId, payment.id),
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .limit(1);
  return job ?? null;
}

// ----------------------------------------------------------------- resend

export class ResendRefusedError extends Error {
  constructor(
    readonly reason: "not_found" | "reversed" | "no_receipt" | "already_queued",
  ) {
    super(`resend refused: ${reason}`);
    this.name = "ResendRefusedError";
  }
}

/**
 * Queues the receipt again for a payment (`messages.resend`). A fresh job, so guardians who already got it get it
 * again: that is the point of a resend. Refused while an earlier job for the payment is still waiting, for a reversed
 * payment, or without a receipt. Audited. The consent gate still runs at send time.
 */
export async function resendReceipt(
  db: Database,
  context: AccessContext,
  paymentId: string,
): Promise<{ jobId: string }> {
  assertCan(context, "messages.resend");
  return db.transaction(async (tx) => {
    const p = schema.payments;
    if (!z.uuid().safeParse(paymentId).success)
      throw new ResendRefusedError("not_found");
    const [payment] = await tx
      .select({ id: p.id, branchId: p.branchId })
      .from(p)
      .where(and(eq(p.tenantId, context.tenantId), eq(p.id, paymentId)))
      .for("update");
    if (!payment || !canAccessBranch(context, payment.branchId))
      throw new ResendRefusedError("not_found");
    const checks = await tx.execute<{ reversed: boolean; receipt: boolean }>(
      sql`select
        exists (select 1 from payment_reversals where tenant_id = ${context.tenantId} and payment_id = ${payment.id}) as reversed,
        exists (select 1 from receipts where tenant_id = ${context.tenantId} and payment_id = ${payment.id}) as receipt`,
    );
    if (checks.rows[0]?.reversed) throw new ResendRefusedError("reversed");
    if (!checks.rows[0]?.receipt) throw new ResendRefusedError("no_receipt");
    const [waiting] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.tenantId, context.tenantId),
          eq(jobs.event, "receipt"),
          eq(jobs.resourceType, "payment"),
          eq(jobs.resourceId, payment.id),
          inArray(jobs.status, ["queued", "running"]),
        ),
      )
      .limit(1);
    if (waiting) throw new ResendRefusedError("already_queued");
    const { id } = await enqueueJob(tx, {
      tenantId: context.tenantId,
      event: "receipt",
      channel: "whatsapp",
      resourceType: "payment",
      resourceId: payment.id,
      idempotencyKey: `resend:${randomUUID()}`,
      createdByUserId: context.userId,
    });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "receipt.resend_queued",
      resourceType: "payment",
      resourceId: payment.id,
      newValues: { jobId: id, channel: "whatsapp" },
    });
    return { jobId: id };
  });
}

// ------------------------------------------------------------------ usage

export type MessageUsage = {
  /** First day of the month, YYYY-MM-DD, institute time. */
  month: string;
  /** Messages handed to the provider this month (each may be charged). */
  handedToProvider: number;
  delivered: number;
  failed: number;
};

/** This month's WhatsApp usage for the institute (`messages.usage`, owner). Months follow the institute's time zone. */
export async function messageUsage(
  db: Database,
  context: AccessContext,
  timeZone: string,
  now: Date = new Date(),
): Promise<MessageUsage> {
  assertCan(context, "messages.usage");
  const result = await db.execute<{
    month: string;
    handed: string;
    delivered: string;
    failed: string;
  }>(sql`
    with bounds as (
      select date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${timeZone}) as local_start
    ), win as (
      select local_start, (local_start at time zone ${timeZone}) as from_at,
        ((local_start + interval '1 month') at time zone ${timeZone}) as to_at from bounds
    )
    select to_char(win.local_start, 'YYYY-MM-DD') as month,
      count(d.id) filter (where d.sent_at >= win.from_at and d.sent_at < win.to_at)::text as handed,
      count(d.id) filter (where d.delivered_at >= win.from_at and d.delivered_at < win.to_at
        or d.read_at >= win.from_at and d.read_at < win.to_at)::text as delivered,
      count(d.id) filter (where d.failed_at >= win.from_at and d.failed_at < win.to_at)::text as failed
    from win
    left join notification_deliveries d on d.tenant_id = ${context.tenantId} and d.channel = 'whatsapp'
    group by win.local_start`);
  const row = result.rows[0]!;
  return {
    month: row.month,
    handedToProvider: Number(row.handed),
    delivered: Number(row.delivered),
    failed: Number(row.failed),
  };
}
