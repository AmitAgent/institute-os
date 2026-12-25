import { randomUUID } from "node:crypto";
import { desc } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";

/**
 * The provider's audit log (Phase 80, ADR-0092), in the control database. Insert only; triggers refuse changes. Never
 * put a secret, or an institute's student or staff data, in `details`.
 */
const pl = schema.providerAuditLogs;

export type ProviderActor = { id: string; email: string; ip: string | null };

export async function writeProviderAudit(
  control: Database,
  entry: Omit<typeof pl.$inferInsert, "id" | "createdAt">,
): Promise<void> {
  await control.insert(pl).values({
    ...entry,
    ipAddress: entry.ipAddress?.slice(0, 100) ?? null,
  });
}

/**
 * Does one provider action with its record: `started` first (if that cannot be written, nothing is done), then the
 * action, then `done` or `failed`. `resultOf` picks what to keep of the result.
 */
export async function auditedAction<T>(
  control: Database,
  actor: ProviderActor,
  entry: {
    action: string;
    /** Null: not about one institute. */
    instituteSlug: string | null;
    details?: Record<string, unknown>;
  },
  work: () => Promise<T>,
  resultOf: (result: T) => Record<string, unknown> = () => ({}),
): Promise<T> {
  const line = {
    providerUserId: actor.id,
    actor: actor.email,
    ipAddress: actor.ip,
    attemptId: randomUUID(),
    action: entry.action,
    instituteSlug: entry.instituteSlug,
  };
  await writeProviderAudit(control, {
    ...line,
    outcome: "started",
    details: entry.details,
  });
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await writeProviderAudit(control, {
      ...line,
      outcome: "failed",
      details: { error: (error as Error)?.name ?? "unknown" },
    });
    throw error;
  }
  await writeProviderAudit(control, {
    ...line,
    outcome: "done",
    details: resultOf(result),
  });
  return result;
}

export const listProviderAudit = (control: Database, limit = 200) =>
  control
    .select()
    .from(pl)
    .orderBy(desc(pl.createdAt), desc(pl.id))
    .limit(limit);
