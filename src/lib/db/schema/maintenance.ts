import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * Institute OS maintenance recharge (Phase 57.1, ADR-0062 amended; replaces the monthly bill of Phase 57). Like a phone recharge:
 * the institute pays in advance for 1 to 12 months at ₹2,000 a month, and the system runs until the last day.
 * After that there are 7 days of grace, then the admin site is blocked until the next recharge. Data is never deleted.
 *
 * Only the provider records a recharge (`npm run maintenance`, or the super admin site); an institute never does.
 * The price is fixed in a CHECK as well, so it cannot change without a migration and a decision record. It was ₹1,111 until
 * Phase 80; every row keeps the monthly price it was made at, and a trigger lets new rows use only today's.
 */
export const MAINTENANCE_FEE_PAISE = 200_000;
const priceCheck = (column: AnyPgColumn) => sql`${column} IN (111100, 200000)`;
export const MAINTENANCE_MAX_MONTHS = 12;
export const MAINTENANCE_GRACE_DAYS = 7;
export const MAINTENANCE_KINDS = ["paid", "free"] as const;
export type MaintenanceKind = (typeof MAINTENANCE_KINDS)[number];
export const MAINTENANCE_RECHARGE_STATUSES = ["active", "cancelled"] as const;
export type MaintenanceRechargeStatus =
  (typeof MAINTENANCE_RECHARGE_STATUSES)[number];

export const maintenanceRecharges = pgTable(
  "maintenance_recharges",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    months: integer("months").notNull(),
    kind: text("kind").notNull(),
    /** The price of one month when this row was made. */
    monthlyPaise: integer("monthly_paise")
      .notNull()
      .default(MAINTENANCE_FEE_PAISE),
    /** months × the monthly price when paid, 0 when free. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** First day this recharge covers. */
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    /** Last day it covers: starts_on + months − 1 day. */
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    /** The day the money reached the provider (paid only). */
    paidOn: date("paid_on", { mode: "string" }),
    /** UPI transaction id or bank reference (paid only). */
    reference: text("reference"),
    note: text("note"),
    status: text("status").notNull().default("active"),
    /** Why a recharge recorded by mistake was cancelled. */
    cancelNote: text("cancel_note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    index("maintenance_recharges_tenant_ends_idx").on(t.tenantId, t.endsOn),
    check(
      "maintenance_recharges_months_valid",
      sql`${t.months} BETWEEN 1 AND 12`,
    ),
    check(
      "maintenance_recharges_kind_valid",
      sql`${t.kind} IN ('paid', 'free')`,
    ),
    check(
      "maintenance_recharges_amount_valid",
      sql`${t.amountPaise} = CASE WHEN ${t.kind} = 'paid' THEN ${t.months} * ${t.monthlyPaise} ELSE 0 END`,
    ),
    check("maintenance_recharges_price_valid", priceCheck(t.monthlyPaise)),
    check(
      "maintenance_recharges_dates_valid",
      sql`${t.endsOn} = (${t.startsOn} + make_interval(months => ${t.months}) - interval '1 day')::date`,
    ),
    check(
      "maintenance_recharges_paid_valid",
      sql`(${t.kind} = 'paid') = (${t.paidOn} IS NOT NULL AND ${t.reference} IS NOT NULL AND btrim(${t.reference}) <> '')`,
    ),
    check(
      "maintenance_recharges_free_valid",
      sql`${t.kind} <> 'free' OR (${t.note} IS NOT NULL AND btrim(${t.note}) <> '')`,
    ),
    check(
      "maintenance_recharges_status_valid",
      sql`${t.status} IN ('active', 'cancelled')`,
    ),
    check(
      "maintenance_recharges_cancel_valid",
      sql`(${t.status} = 'cancelled') = (${t.cancelNote} IS NOT NULL AND btrim(${t.cancelNote}) <> '')`,
    ),
    check(
      "maintenance_recharges_text_valid",
      sql`coalesce(char_length(${t.reference}), 0) <= 100 AND coalesce(char_length(${t.note}), 0) <= 300 AND coalesce(char_length(${t.cancelNote}), 0) <= 300`,
    ),
  ],
);

/**
 * Where the recharge reminder goes (Phase 57.1 later items, ADR-0084): the owner's WhatsApp number, set by the provider
 * (`npm run maintenance -- --owner-whatsapp`). One row per institute.
 */
export const maintenanceContacts = pgTable(
  "maintenance_contacts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Digits with country code, e.g. 919876543210. */
    whatsappNumber: text("whatsapp_number").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("maintenance_contacts_tenant_key").on(t.tenantId),
    check(
      "maintenance_contacts_number_valid",
      sql`${t.whatsappNumber} ~ '^[1-9][0-9]{9,14}$'`,
    ),
  ],
);

export const MAINTENANCE_REMINDER_DAYS = [7, 1] as const;

/** One WhatsApp reminder per recharge end date and step (7 days, 1 day before), so none is sent twice. */
export const maintenanceReminders = pgTable(
  "maintenance_reminders",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** The last day of the recharge the reminder is about. */
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    daysBefore: integer("days_before").notNull(),
    status: text("status").notNull(),
    providerMessageId: text("provider_message_id"),
    errorCode: text("error_code"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("maintenance_reminders_once_key").on(
      t.tenantId,
      t.endsOn,
      t.daysBefore,
    ),
    check(
      "maintenance_reminders_valid",
      sql`${t.daysBefore} IN (7, 1) AND ${t.status} IN ('sent', 'failed')
        AND (${t.status} = 'sent') = (${t.providerMessageId} IS NOT NULL)
        AND (${t.status} = 'failed') = (${t.errorCode} IS NOT NULL)`,
    ),
  ],
);

export const MAINTENANCE_ORDER_STATUSES = [
  "created",
  "paid",
  "failed",
  "review",
] as const;
export type MaintenanceOrderStatus =
  (typeof MAINTENANCE_ORDER_STATUSES)[number];

/**
 * An online recharge payment (ADR-0084): the owner picks the months, the server fixes the amount and opens a gateway
 * order on the provider's account. Paid (checked with the gateway, or by its webhook) makes exactly one recharge.
 * A payment whose amount does not match goes to `review` and makes no recharge.
 */
export const maintenanceOrders = pgTable(
  "maintenance_orders",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    months: integer("months").notNull(),
    monthlyPaise: integer("monthly_paise")
      .notNull()
      .default(MAINTENANCE_FEE_PAISE),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    provider: text("provider").notNull(),
    providerOrderId: text("provider_order_id").notNull(),
    providerPaymentId: text("provider_payment_id"),
    status: text("status").notNull().default("created"),
    rechargeId: uuid("recharge_id").references(() => maintenanceRecharges.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    settledAt: timestamp("settled_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
  },
  (t) => [
    unique("maintenance_orders_provider_order_key").on(
      t.provider,
      t.providerOrderId,
    ),
    unique("maintenance_orders_recharge_key").on(t.rechargeId),
    index("maintenance_orders_tenant_idx").on(t.tenantId, t.createdAt),
    check(
      "maintenance_orders_amount_valid",
      sql`${t.months} BETWEEN 1 AND 12 AND ${t.amountPaise} = ${t.months} * ${t.monthlyPaise}`,
    ),
    check("maintenance_orders_price_valid", priceCheck(t.monthlyPaise)),
    check(
      "maintenance_orders_status_valid",
      sql`${t.status} IN ('created', 'paid', 'failed', 'review') AND ${t.provider} IN ('mock', 'razorpay')
        AND (${t.status} = 'paid') = (${t.rechargeId} IS NOT NULL)
        AND (${t.status} = 'created') = (${t.settledAt} IS NULL)`,
    ),
  ],
);
