import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantIdColumn } from "./tenancy";

/**
 * Institute OS maintenance charge (Phase 57, ADR-0062): what the institute pays the Institute OS provider each month
 * for the server, its database, backups, updates and support. Not part of the institute's own fees.
 *
 * The amount is fixed at ₹1,111 a month and copied into each month's row, so history keeps the amount that applied.
 * Only the provider records a month as paid or waived (`npm run maintenance`); the app reads these rows and never
 * writes them, so nobody at the institute can mark their own charge paid.
 */
export const MAINTENANCE_FEE_PAISE = 111_100;
export const MAINTENANCE_DUE_DAY = 10;
export const MAINTENANCE_STATUSES = ["due", "paid", "waived"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

const statusList = sql.raw(
  MAINTENANCE_STATUSES.map((s) => `'${s}'`).join(", "),
);

export const maintenanceCharges = pgTable(
  "maintenance_charges",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** First day of the month the charge is for. */
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    status: text("status").notNull().default("due"),
    /** The day the money reached the provider (paid only). */
    paidOn: date("paid_on", { mode: "string" }),
    /** UPI transaction id or bank reference (paid only). */
    reference: text("reference"),
    note: text("note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("maintenance_charges_tenant_month_key").on(
      t.tenantId,
      t.periodMonth,
    ),
    check(
      "maintenance_charges_month_valid",
      sql`${t.periodMonth} = date_trunc('month', ${t.periodMonth})::date`,
    ),
    check(
      "maintenance_charges_amount_valid",
      sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= 10000000`,
    ),
    check(
      "maintenance_charges_status_valid",
      sql`${t.status} IN (${statusList})`,
    ),
    check(
      "maintenance_charges_paid_valid",
      sql`(${t.status} = 'paid') = (${t.paidOn} IS NOT NULL AND ${t.reference} IS NOT NULL AND btrim(${t.reference}) <> '')`,
    ),
    check(
      "maintenance_charges_waived_valid",
      sql`${t.status} <> 'waived' OR (${t.note} IS NOT NULL AND btrim(${t.note}) <> '')`,
    ),
    check(
      "maintenance_charges_text_valid",
      sql`coalesce(char_length(${t.reference}), 0) <= 100 AND coalesce(char_length(${t.note}), 0) <= 300`,
    ),
  ],
);
