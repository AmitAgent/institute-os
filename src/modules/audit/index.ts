import type { Database } from "@/lib/db";
import { schema } from "@/lib/db";

/**
 * Audit write path (README §5.6, §32.6). Insert only: the table has no update or delete function here,
 * and a database trigger rejects UPDATE, DELETE and TRUNCATE. Call it inside the same transaction as the
 * change it describes, so the change and its record succeed or fail together.
 *
 * Put only ids and the fields that changed in the values. Never passwords, tokens or unneeded personal data.
 */
export type DbTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
export type DbExecutor = Database | DbTransaction;

export type AuditEntry = {
  tenantId: string;
  /** The signed-in person, or null when a setup script or a scheduled run made the change. */
  actorUserId: string | null;
  source: "app" | "script";
  action: string;
  resourceType: string;
  resourceId: string;
  outcome?: "success" | "denied" | "failure";
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  reason?: string | null;
  requestId?: string | null;
};

export async function writeAuditLog(
  executor: DbExecutor,
  entry: AuditEntry,
): Promise<void> {
  await executor.insert(schema.auditLogs).values(rowOf(entry));
}

/** Many entries at once, for an import. */
export async function writeAuditLogs(
  executor: DbExecutor,
  entries: AuditEntry[],
): Promise<void> {
  for (let i = 0; i < entries.length; i += 500)
    await executor
      .insert(schema.auditLogs)
      .values(entries.slice(i, i + 500).map(rowOf));
}

function rowOf(entry: AuditEntry) {
  return {
    tenantId: entry.tenantId,
    actorUserId: entry.actorUserId,
    source: entry.source,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    outcome: entry.outcome ?? "success",
    previousValues: entry.previousValues ?? null,
    newValues: entry.newValues ?? null,
    reason: entry.reason?.slice(0, 500) ?? null,
    requestId: entry.requestId?.slice(0, 100) ?? null,
  };
}
