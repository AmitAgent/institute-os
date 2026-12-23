import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  PARENT_UPDATE_TYPES,
  type ParentUpdateType,
} from "@/lib/db/schema/parent-updates";
import { writeAuditLog } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { listMyChildren, myGuardianId } from "./children";

/**
 * Parent updates in the portal (Phase 73, ADR-0078): the confirmed updates about this guardian's own children (homework
 * area shared), and the guardian's opt-out per type. Withdrawn updates and drafts are never shown; nor is anything
 * about another family's child.
 */
const FLAG = "education.parent_updates" as const;
export { PARENT_UPDATE_TYPES };
const pu = schema.parentUpdates;
const puo = schema.parentUpdateOptOuts;

export type MyUpdates = {
  updates: {
    id: string;
    child: string;
    type: ParentUpdateType;
    body: string;
    howToHelp: string;
    confirmedAt: Date;
  }[];
  optedOut: ParentUpdateType[];
};

export async function myParentUpdates(
  db: Database,
  context: AccessContext,
): Promise<MyUpdates | null> {
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return null;
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return null;
  const children = (await listMyChildren(db, context)).filter((c) =>
    c.permittedAccess.includes("homework"),
  );
  const names = new Map(children.map((c) => [c.studentId, c.fullName]));
  const [rows, outs] = await Promise.all([
    children.length
      ? db
          .select({
            id: pu.id,
            studentId: pu.studentId,
            type: pu.type,
            body: pu.body,
            howToHelp: pu.howToHelp,
            confirmedAt: pu.confirmedAt,
          })
          .from(pu)
          .where(
            and(
              eq(pu.tenantId, context.tenantId),
              eq(pu.status, "confirmed"),
              inArray(pu.studentId, [...names.keys()]),
            ),
          )
          .orderBy(desc(pu.confirmedAt))
          .limit(50)
      : Promise.resolve([]),
    db
      .select({ type: puo.type })
      .from(puo)
      .where(
        and(eq(puo.tenantId, context.tenantId), eq(puo.guardianId, guardianId)),
      ),
  ]);
  return {
    updates: rows.map((r) => ({
      id: r.id,
      child: names.get(r.studentId)!,
      type: r.type,
      body: r.body,
      howToHelp: r.howToHelp,
      confirmedAt: r.confirmedAt!,
    })),
    optedOut: outs.map((o) => o.type),
  };
}

/** The guardian turns one update type off (or back on) for themselves. Audited without any message text. */
export async function setMyUpdateOptOut(
  db: Database,
  context: AccessContext,
  type: string,
  optOut: boolean,
): Promise<void> {
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return;
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return;
  const t = z.enum(PARENT_UPDATE_TYPES).parse(type);
  await db.transaction(async (tx) => {
    if (optOut)
      await tx
        .insert(puo)
        .values({ tenantId: context.tenantId, guardianId, type: t })
        .onConflictDoNothing();
    else
      await tx
        .delete(puo)
        .where(
          and(
            eq(puo.tenantId, context.tenantId),
            eq(puo.guardianId, guardianId),
            eq(puo.type, t),
          ),
        );
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: optOut ? "parent_update.opted_out" : "parent_update.opted_in",
      resourceType: "guardian",
      resourceId: guardianId,
      newValues: { type: t },
      requestId: context.requestId ?? null,
    });
  });
}
