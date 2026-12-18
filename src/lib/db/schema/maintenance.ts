import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantIdColumn } from "./tenancy";

/**
 * Institute OS maintenance recharge (Phase 57.1, ADR-0062 amended; replaces the monthly bill of Phase 57). Like a phone recharge:
 * the institute pays in advance for 1 to 12 months at ₹1,111 a month, and the system runs until the last day.
 * After that there are 7 days of grace, then the admin site is blocked until the next recharge. Data is never deleted.
 *
 * Only the provider records a recharge (`npm run maintenance`); the app reads these rows and never writes them.
 * The price is fixed in a CHECK as well, so it cannot change without a migration and a decision record.
 */
export const MAINTENANCE_FEE_PAISE = 111_100;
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
    /** months × ₹1,111 when paid, 0 when free. */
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
      sql`${t.amountPaise} = CASE WHEN ${t.kind} = 'paid' THEN ${t.months} * 111100 ELSE 0 END`,
    ),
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
