import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  FEATURE_FLAG_KEYS,
  type FeatureFlagKey,
} from "@/lib/db/schema/operations";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Per-institute feature switches (Phase 58, ADR-0063). Off unless the owner turned the key on. Services call
 * `assertFeature` before a write and `isFeatureEnabled` to hide entry points; switching off never deletes records.
 */
export { FEATURE_FLAG_KEYS, type FeatureFlagKey };

const ff = schema.instituteFeatureFlags;

export class FeatureOffError extends Error {
  constructor(readonly key: FeatureFlagKey) {
    super(
      "This feature is switched off for your institute. The owner can switch it on under Features.",
    );
    this.name = "FeatureOffError";
  }
}

/** Some features need another one on first (AI drafting of activities needs activities, and so on). */
export const FEATURE_REQUIRES: Partial<Record<FeatureFlagKey, FeatureFlagKey>> =
  {
    "education.concepts": "education.lessons",
    "education.resource_processing": "education.concepts",
    "education.activities": "education.concepts",
    "education.practice": "education.activities",
    "education.insights": "education.practice",
    "education.interventions": "education.insights",
    "education.parent_notes": "education.lessons",
    "education.impact": "education.insights",
    "education.sharing": "education.concepts",
    "attendance.card_detailed": "attendance.card",
    "students.growth": "students.history",
    "education.support": "education.insights",
    "education.experience": "education.insights",
    "education.parent_updates": "students.history",
  };

export async function isFeatureEnabled(
  db: DbExecutor,
  tenantId: string,
  key: FeatureFlagKey,
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: ff.enabled })
    .from(ff)
    .where(and(eq(ff.tenantId, tenantId), eq(ff.key, key)));
  return row?.enabled ?? false;
}

export async function assertFeature(
  db: DbExecutor,
  tenantId: string,
  key: FeatureFlagKey,
): Promise<void> {
  if (!(await isFeatureEnabled(db, tenantId, key)))
    throw new FeatureOffError(key);
}

export type FeatureFlagView = {
  key: FeatureFlagKey;
  enabled: boolean;
  requires: FeatureFlagKey | null;
  changedAt: Date | null;
  changedByName: string | null;
};

/** Every known switch with its state (`features.manage`, every branch). */
export async function listFeatureFlags(
  db: Database,
  context: AccessContext,
): Promise<FeatureFlagView[]> {
  assertCanAcrossAllBranches(context, "features.manage");
  const u = schema.users;
  const rows = await db
    .select({
      key: ff.key,
      enabled: ff.enabled,
      changedAt: ff.changedAt,
      changedByName: u.name,
    })
    .from(ff)
    .innerJoin(u, eq(u.id, ff.changedByUserId))
    .where(eq(ff.tenantId, context.tenantId));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return FEATURE_FLAG_KEYS.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      enabled: row?.enabled ?? false,
      requires: FEATURE_REQUIRES[key] ?? null,
      changedAt: row?.changedAt ?? null,
      changedByName: row?.changedByName ?? null,
    };
  });
}

export const featureFlagSchema = z.object({
  key: z.enum(FEATURE_FLAG_KEYS, "Choose a feature."),
  enabled: z.boolean(),
});

export class FeatureDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeatureDependencyError";
  }
}

/**
 * Turns one switch on or off (`features.manage`, every branch), recording the actual member. Turning a feature on
 * needs what it builds on; turning one off also turns off what depends on it, so nothing is left half on.
 */
export async function setFeatureFlag(
  db: Database,
  context: AccessContext,
  input: z.input<typeof featureFlagSchema>,
): Promise<{ changed: FeatureFlagKey[] }> {
  assertCanAcrossAllBranches(context, "features.manage");
  const data = featureFlagSchema.parse(input);
  return db.transaction(async (tx) => {
    // One lock per institute, so two owners switching at once cannot leave a dependant on without its base.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`feature_flags:${context.tenantId}`}))`,
    );
    const current = new Map(
      (
        await tx
          .select({ key: ff.key, enabled: ff.enabled })
          .from(ff)
          .where(eq(ff.tenantId, context.tenantId))
      ).map((r) => [r.key, r.enabled]),
    );
    const targets: FeatureFlagKey[] = [data.key];
    if (data.enabled) {
      const base = FEATURE_REQUIRES[data.key];
      if (base && !current.get(base))
        throw new FeatureDependencyError(
          `Switch on “${base}” first: this feature builds on it.`,
        );
    } else {
      // Everything that (directly or through another) builds on this key goes off with it.
      let added = true;
      while (added) {
        added = false;
        for (const [key, base] of Object.entries(FEATURE_REQUIRES))
          if (
            base &&
            targets.includes(base) &&
            !targets.includes(key as FeatureFlagKey)
          ) {
            targets.push(key as FeatureFlagKey);
            added = true;
          }
      }
    }
    const changed = targets.filter(
      (key) => (current.get(key) ?? false) !== data.enabled,
    );
    for (const key of changed) {
      await tx
        .insert(ff)
        .values({
          tenantId: context.tenantId,
          key,
          enabled: data.enabled,
          changedByUserId: context.userId,
          changedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [ff.tenantId, ff.key],
          set: {
            enabled: data.enabled,
            changedByUserId: context.userId,
            changedAt: new Date(),
          },
        });
      await writeAuditLog(tx, {
        tenantId: context.tenantId,
        actorUserId: context.userId,
        source: "app",
        action: "feature_flag.changed",
        resourceType: "tenant",
        resourceId: context.tenantId,
        previousValues: { key, enabled: current.get(key) ?? false },
        newValues: { key, enabled: data.enabled },
        requestId: context.requestId ?? null,
      });
    }
    return { changed };
  });
}
