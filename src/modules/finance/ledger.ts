import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema } from "@/lib/db";
import type { DbExecutor } from "@/modules/audit";

/**
 * The ledger's shared definitions (Phases 16B-17B, ADR-0019 and ADR-0020): what counts. A cancelled invoice counts for
 * nothing; an allocation counts while it is live (not reversed); a reversed payment has nothing left to allocate.
 * Every sum is computed from the rows on read and never stored.
 */
const cancellations = schema.feeInvoiceCancellations;
const alloc = schema.paymentAllocations;
const allocReversals = schema.paymentAllocationReversals;
const payReversals = schema.paymentReversals;

/** SQL: true when the invoice in `invoiceColumn` has been cancelled (16B). */
export function cancelledSql(
  tenantColumn: AnyPgColumn,
  invoiceColumn: AnyPgColumn,
): SQL {
  return sql`exists (select 1 from ${cancellations} where ${cancellations.tenantId} = ${tenantColumn} and ${cancellations.invoiceId} = ${invoiceColumn})`;
}

/** SQL: true when the `payment_allocations` row in the query is live, that is, not reversed (17B.1). */
export function liveAllocationSql(): SQL {
  return sql`not exists (select 1 from ${allocReversals} where ${allocReversals.tenantId} = ${alloc.tenantId} and ${allocReversals.allocationId} = ${alloc.id})`;
}

/** SQL: true when the payment in `paymentColumn` has been reversed (17B.1). */
export function reversedPaymentSql(
  tenantColumn: AnyPgColumn,
  paymentColumn: AnyPgColumn,
): SQL {
  return sql`exists (select 1 from ${payReversals} where ${payReversals.tenantId} = ${tenantColumn} and ${payReversals.paymentId} = ${paymentColumn})`;
}

function toSafeNumber(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new RangeError("amount out of range");
  return n;
}

async function liveSums(
  db: DbExecutor,
  tenantId: string,
  key: typeof alloc.invoiceId | typeof alloc.paymentId,
  ids: string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: key,
      total: sql<string>`coalesce(sum(${alloc.amountPaise}), 0)::text`,
    })
    .from(alloc)
    .where(
      and(eq(alloc.tenantId, tenantId), inArray(key, ids), liveAllocationSql()),
    )
    .groupBy(key);
  return new Map(rows.map((row) => [row.id, toSafeNumber(row.total)]));
}

/** Paise covered by live allocations, per invoice. */
export function allocatedByInvoice(
  db: DbExecutor,
  tenantId: string,
  invoiceIds: string[],
): Promise<Map<string, number>> {
  return liveSums(db, tenantId, alloc.invoiceId, invoiceIds);
}

/** Paise of each payment already applied by live allocations. */
export function allocatedByPayment(
  db: DbExecutor,
  tenantId: string,
  paymentIds: string[],
): Promise<Map<string, number>> {
  return liveSums(db, tenantId, alloc.paymentId, paymentIds);
}

/** Paise covered by live allocations on one fee account's invoices. */
export async function allocatedForAccount(
  db: DbExecutor,
  tenantId: string,
  feeAccountId: string,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<string>`coalesce(sum(${alloc.amountPaise}), 0)::text`,
    })
    .from(alloc)
    .where(
      and(
        eq(alloc.tenantId, tenantId),
        eq(alloc.feeAccountId, feeAccountId),
        liveAllocationSql(),
      ),
    );
  return toSafeNumber(row?.total);
}

const adj = schema.feeAdjustments;
const refunds = schema.feeRefunds;

/** SQL: paise of live adjustments (write-offs, corrections) on the invoice in `invoiceColumn` (Phase 42). */
export function adjustedSql(
  tenantColumn: AnyPgColumn,
  invoiceColumn: AnyPgColumn,
): SQL {
  return sql`(select coalesce(sum(${adj.amountPaise}), 0) from ${adj} where ${adj.tenantId} = ${tenantColumn} and ${adj.invoiceId} = ${invoiceColumn} and ${adj.reversedAt} is null)`;
}

/** Paise each invoice no longer asks for (live adjustments), per invoice (Phase 42). */
export async function adjustedByInvoice(
  db: DbExecutor,
  tenantId: string,
  invoiceIds: string[],
): Promise<Map<string, number>> {
  if (invoiceIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: adj.invoiceId,
      total: sql<string>`coalesce(sum(${adj.amountPaise}), 0)::text`,
    })
    .from(adj)
    .where(
      and(
        eq(adj.tenantId, tenantId),
        inArray(adj.invoiceId, invoiceIds),
        sql`${adj.reversedAt} is null`,
      ),
    )
    .groupBy(adj.invoiceId);
  return new Map(rows.map((row) => [row.id, toSafeNumber(row.total)]));
}

/** Paise of each payment held by refunds that are requested or approved (Phase 42). */
export async function refundsHeldByPayment(
  db: DbExecutor,
  tenantId: string,
  paymentIds: string[],
): Promise<Map<string, number>> {
  if (paymentIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: refunds.paymentId,
      total: sql<string>`coalesce(sum(${refunds.amountPaise}), 0)::text`,
    })
    .from(refunds)
    .where(
      and(
        eq(refunds.tenantId, tenantId),
        inArray(refunds.paymentId, paymentIds),
        inArray(refunds.status, ["requested", "approved"]),
      ),
    )
    .groupBy(refunds.paymentId);
  return new Map(rows.map((row) => [row.id, toSafeNumber(row.total)]));
}

/**
 * Where a fee account stands now (Phase 42): live invoices, less live adjustments, less payments that are not
 * reversed, plus approved refunds. Positive is owed; negative is an advance. Used for the balance printed on a receipt
 * at payment time.
 */
export async function accountPosition(
  db: DbExecutor,
  tenantId: string,
  feeAccountId: string,
): Promise<number> {
  const item = schema.feeInvoiceItems;
  const pay = schema.payments;
  const result = await db.execute<{ owed: string }>(sql`
    select (
      (select coalesce(sum(${item.amountPaise}), 0) from ${item}
        where ${item.tenantId} = ${tenantId} and ${item.feeAccountId} = ${feeAccountId}
          and not ${cancelledSql(item.tenantId, item.invoiceId)})
      - (select coalesce(sum(a.amount_paise), 0) from fee_adjustments a
          where a.tenant_id = ${tenantId} and a.fee_account_id = ${feeAccountId} and a.reversed_at is null)
      - (select coalesce(sum(${pay.amountPaise}), 0) from ${pay}
          where ${pay.tenantId} = ${tenantId} and ${pay.feeAccountId} = ${feeAccountId}
            and not ${reversedPaymentSql(pay.tenantId, pay.id)})
      + (select coalesce(sum(r.amount_paise), 0) from fee_refunds r
          where r.tenant_id = ${tenantId} and r.fee_account_id = ${feeAccountId} and r.status = 'approved')
    )::text as owed`);
  return toSafeNumber(result.rows[0]?.owed);
}
