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
