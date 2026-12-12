import type { Database } from "@/lib/db";
import { enqueueJob } from "@/jobs/runner";
import type { DbExecutor } from "@/modules/audit";

/**
 * Queues a payment's receipt message (Phase 25B.1, ADR-0032) as an outbox row in the payment's transaction, inside a
 * savepoint: the job exists exactly when the payment does, and if queuing ever failed, only the savepoint rolls back
 * and the payment still commits. Sending happens later, in the job runner. Kept out of the finance module, which never
 * logs.
 */
export async function queueReceiptMessage(
  tx: DbExecutor & Pick<Database, "transaction">,
  input: { tenantId: string; userId: string; paymentId: string },
): Promise<void> {
  try {
    await tx.transaction(async (savepoint) => {
      await enqueueJob(savepoint, {
        tenantId: input.tenantId,
        event: "receipt",
        channel: "whatsapp",
        resourceType: "payment",
        resourceId: input.paymentId,
        idempotencyKey: `payment:${input.paymentId}`,
        createdByUserId: input.userId,
      });
    });
  } catch (error) {
    // Only the kind of error: never the message, which may carry data.
    console.error("[notifications] receipt message not queued", {
      kind: error instanceof Error ? error.name : typeof error,
    });
  }
}
