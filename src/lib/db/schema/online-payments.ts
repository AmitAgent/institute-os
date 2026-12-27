import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { feeInvoices, payments } from "./finance";
import { users } from "./identity";
import { feeRefunds } from "./money-out";
import { tenantIdColumn } from "./tenancy";

/**
 * Online fee payments (Phase 49, ADR-0057). The gateway only moves money; the ERP decides how much (from the invoice,
 * on the server), and records it through the same payment path as staff (receipt, WhatsApp message, audit). No card,
 * UPI or bank details are ever stored, and no webhook body is kept: only ids, amounts and outcomes.
 */
export const GATEWAY_KINDS = ["mock", "razorpay"] as const;
export type GatewayKind = (typeof GATEWAY_KINDS)[number];
export const INTENT_STATUSES = ["created", "paid"] as const;
export type IntentStatus = (typeof INTENT_STATUSES)[number];
export const GATEWAY_REFUND_STATUSES = [
  "pending",
  "sending",
  "sent",
  "processed",
  "failed",
] as const;
export type GatewayRefundStatus = (typeof GATEWAY_REFUND_STATUSES)[number];

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const providerCheck = (column: unknown) =>
  sql`${column} IN ('mock', 'razorpay')`;

/** One attempt to pay one invoice online: the amount fixed by the server and the gateway's order for it. */
export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** The invoice this pays, or the oldest one when it pays several. */
    invoiceId: uuid("invoice_id").notNull(),
    /** The other invoices of the same account it pays, oldest first (Phase 94: everything overdue at once). */
    alsoInvoiceIds: uuid("also_invoice_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    feeAccountId: uuid("fee_account_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    provider: text("provider").$type<GatewayKind>().notNull(),
    mode: text("mode").$type<"test" | "live">().notNull(),
    providerOrderId: text("provider_order_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    status: text("status").$type<IntentStatus>().notNull().default("created"),
    expiresAt: timestamptz("expires_at").notNull(),
    providerPaymentId: text("provider_payment_id"),
    paymentId: uuid("payment_id"),
    paidAt: timestamptz("paid_at"),
    lastFailureCode: text("last_failure_code"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("payment_intents_order_key").on(t.provider, t.providerOrderId),
    unique("payment_intents_provider_payment_key").on(
      t.provider,
      t.providerPaymentId,
    ),
    unique("payment_intents_payment_key").on(t.tenantId, t.paymentId),
    index("payment_intents_invoice_idx").on(t.tenantId, t.invoiceId),
    foreignKey({
      name: "payment_intents_invoice_fk",
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [feeInvoices.tenantId, feeInvoices.id],
    }),
    foreignKey({
      name: "payment_intents_payment_fk",
      columns: [t.tenantId, t.paymentId],
      foreignColumns: [payments.tenantId, payments.id],
    }),
    check("payment_intents_provider_valid", providerCheck(t.provider)),
    check(
      "payment_intents_values_valid",
      sql`${t.mode} IN ('test', 'live') AND ${t.currency} = 'INR'
        AND ${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND char_length(${t.providerOrderId}) BETWEEN 1 AND 100
        AND (${t.providerPaymentId} IS NULL OR char_length(${t.providerPaymentId}) BETWEEN 1 AND 100)
        AND (${t.lastFailureCode} IS NULL OR ${t.lastFailureCode} ~ '^[a-z0-9_]{1,60}$')
        AND ${t.expiresAt} > ${t.createdAt}`,
    ),
    check(
      "payment_intents_also_valid",
      sql`cardinality(${t.alsoInvoiceIds}) <= 49 AND NOT (${t.invoiceId} = ANY (${t.alsoInvoiceIds}))`,
    ),
    check(
      "payment_intents_status_valid",
      sql`${t.status} IN ('created', 'paid')
        AND (${t.status} = 'paid') = (${t.providerPaymentId} IS NOT NULL)
        AND (${t.status} = 'paid') = (${t.paymentId} IS NOT NULL)
        AND (${t.status} = 'paid') = (${t.paidAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Every gateway webhook call that passed its signature check, once (idempotent on the provider's event id). Ids and
 * the outcome only: never the body, which can hold the payer's contact details.
 */
export const gatewayEvents = pgTable(
  "gateway_events",
  {
    id: idColumn(),
    provider: text("provider").$type<GatewayKind>().notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    tenantId: uuid("tenant_id"),
    providerOrderId: text("provider_order_id"),
    providerPaymentId: text("provider_payment_id"),
    outcome: text("outcome").notNull(),
    receivedAt: createdAtColumn(),
  },
  (t) => [
    // Per institute: each has its own gateway account, and one must not be able to block another's event.
    unique("gateway_events_event_key").on(t.tenantId, t.provider, t.eventId),
    check("gateway_events_provider_valid", providerCheck(t.provider)),
    check(
      "gateway_events_values_valid",
      sql`char_length(${t.eventId}) BETWEEN 1 AND 100
        AND ${t.eventType} ~ '^[a-z_.]{1,60}$'
        AND ${t.outcome} IN ('applied', 'duplicate_payment', 'ignored', 'unmatched', 'amount_mismatch', 'failure_noted', 'refund_updated')
        AND (${t.providerOrderId} IS NULL OR char_length(${t.providerOrderId}) BETWEEN 1 AND 100)
        AND (${t.providerPaymentId} IS NULL OR char_length(${t.providerPaymentId}) BETWEEN 1 AND 100)`,
    ),
  ],
);

/**
 * An approved refund of an online payment, sent back through the gateway. The row is the outbox: written in the
 * approval's transaction, then sent (and retried) by `sendGatewayRefunds`. `sending` that never finished needs a person
 * to check the gateway before trying again, so money is never sent back twice.
 */
export const gatewayRefunds = pgTable(
  "gateway_refunds",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    refundId: uuid("refund_id").notNull(),
    provider: text("provider").$type<GatewayKind>().notNull(),
    providerPaymentId: text("provider_payment_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    status: text("status")
      .$type<GatewayRefundStatus>()
      .notNull()
      .default("pending"),
    providerRefundId: text("provider_refund_id"),
    attempts: integer("attempts").notNull().default(0),
    lastErrorCode: text("last_error_code"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("gateway_refunds_refund_key").on(t.tenantId, t.refundId),
    unique("gateway_refunds_provider_refund_key").on(
      t.provider,
      t.providerRefundId,
    ),
    index("gateway_refunds_status_idx").on(t.status),
    foreignKey({
      name: "gateway_refunds_refund_fk",
      columns: [t.tenantId, t.refundId],
      foreignColumns: [feeRefunds.tenantId, feeRefunds.id],
    }),
    check("gateway_refunds_provider_valid", providerCheck(t.provider)),
    check(
      "gateway_refunds_values_valid",
      sql`${t.status} IN ('pending', 'sending', 'sent', 'processed', 'failed')
        AND ${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000000000
        AND ${t.attempts} BETWEEN 0 AND 20
        AND (${t.status} IN ('sent', 'processed')) <= (${t.providerRefundId} IS NOT NULL)
        AND (${t.lastErrorCode} IS NULL OR ${t.lastErrorCode} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);
