import type { Database } from "@/lib/db";
import { NOTIFICATION_CHANNELS } from "@/lib/db/schema/notifications";
import { enqueueJob } from "@/jobs/runner";
import type { DbExecutor } from "@/modules/audit";
import { loadInstituteSettings } from "./settings";

/**
 * Queues a payment's receipt messages (Phase 25B.1, ADR-0032; email from 26B) as outbox rows in the payment's
 * transaction, inside a savepoint: the jobs exist exactly when the payment does, and if queuing ever failed, only the
 * savepoint rolls back and the payment still commits. Sending happens later, in the job runner.
 *
 * One job per channel the institute has switched on for receipts, so a channel nobody can use does not fill the
 * history with "no recipient" failures. The resolver still decides each guardian at send time.
 * Kept out of the finance module, which never logs.
 */
export async function queueReceiptMessage(
  tx: DbExecutor & Pick<Database, "transaction">,
  input: { tenantId: string; userId: string; paymentId: string },
): Promise<void> {
  try {
    await tx.transaction(async (savepoint) => {
      const settings = await loadInstituteSettings(savepoint, input.tenantId);
      for (const channel of NOTIFICATION_CHANNELS) {
        if (!settings.switches.receipt[channel]) continue;
        await enqueueJob(savepoint, {
          tenantId: input.tenantId,
          event: "receipt",
          channel,
          resourceType: "payment",
          resourceId: input.paymentId,
          idempotencyKey: `payment:${input.paymentId}`,
          createdByUserId: input.userId,
        });
      }
    });
  } catch (error) {
    // Only the kind of error: never the message, which may carry data.
    console.error("[notifications] receipt message not queued", {
      kind: error instanceof Error ? error.name : typeof error,
    });
  }
}
