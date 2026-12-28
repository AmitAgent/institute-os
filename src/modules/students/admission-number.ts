import { sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { DbTransaction } from "@/modules/audit";
import { ADMISSION_NUMBER_DIGITS, ADMISSION_NUMBER_PREFIX } from "./constants";

/** `ADM-00007`. The number is stored as plain text, so the format can change later without a migration. */
export function formatAdmissionNumber(sequence: number): string {
  return `${ADMISSION_NUMBER_PREFIX}${String(sequence).padStart(ADMISSION_NUMBER_DIGITS, "0")}`;
}

/**
 * Takes the next admission number for an institute. It MUST be called inside the transaction that stores the number:
 * the upsert locks the institute's counter row until that transaction ends, so two admissions at the same moment
 * queue up and receive different numbers, and a transaction that rolls back never uses one up (no gaps from failures).
 * The caller has already checked that the person may activate enrollments; there is no permission check here.
 */
export async function issueAdmissionNumber(
  tx: DbTransaction,
  tenantId: string,
): Promise<string> {
  return (await issueAdmissionNumbers(tx, tenantId, 1))[0]!;
}

/**
 * The next `count` numbers, in order. `above`: numbers up to this one were given by the institute itself (the student
 * import, Phase 104), so ours go on after it and can never be the same.
 */
export async function issueAdmissionNumbers(
  tx: DbTransaction,
  tenantId: string,
  count: number,
  above = 0,
): Promise<string[]> {
  const counter = schema.admissionNumberCounters;
  const [row] = await tx
    .insert(counter)
    .values({ tenantId, lastNumber: above + count })
    .onConflictDoUpdate({
      target: counter.tenantId,
      set: {
        lastNumber: sql`greatest(${counter.lastNumber}, ${above}::int) + ${count}::int`,
      },
    })
    .returning({ last: counter.lastNumber });
  const first = row!.last - count + 1;
  return Array.from({ length: count }, (_, i) =>
    formatAdmissionNumber(first + i),
  );
}
