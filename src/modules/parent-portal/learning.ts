import type { Database } from "@/lib/db";
import type { StorageAdapter } from "@/integrations/storage/types";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  guardianLearningFileLink,
  listLearningForGuardian,
  type GuardianLearningItem,
} from "@/modules/learning";
import { myGuardianId } from "./children";

/**
 * Homework and resources for the signed-in parent (Phase 23B.2, ADR-0030). The guardian comes only from the session;
 * which items, only from the server-side audience resolution through links that allow homework.
 */
export async function listMyLearning(
  db: Database,
  context: AccessContext,
): Promise<GuardianLearningItem[]> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return [];
  return listLearningForGuardian(db, context.tenantId, guardianId);
}

/** A five-minute link to the file of an item this parent may see, or null. Audited. */
export async function myLearningFileLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  itemId: string,
): Promise<string | null> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return null;
  return guardianLearningFileLink(
    db,
    storage,
    {
      tenantId: context.tenantId,
      guardianId,
      userId: context.userId,
      requestId: context.requestId ?? null,
    },
    itemId,
  );
}
