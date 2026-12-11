import type { Database } from "@/lib/db";
import {
  getGuardianNotificationPreferences,
  listNoticesForGuardian,
  saveGuardianNotificationPreferences,
  type GuardianNotice,
  type NotificationPreferences,
  type PreferencesInput,
} from "@/modules/communications";
import type { AccessContext } from "@/modules/identity-access/policy";
import { myGuardianId } from "./children";

/**
 * Notices and message preferences for the signed-in parent (Phase 21B, ADR-0028). Who the guardian is comes only from
 * the session; which notices only from the server-side audience resolution. Nothing from the browser picks a guardian.
 */
export async function listMyNotices(
  db: Database,
  context: AccessContext,
): Promise<GuardianNotice[]> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return [];
  return listNoticesForGuardian(db, context.tenantId, guardianId);
}

/** The parent's own preferences (or the defaults), or null for an account that is not a guardian here. */
export async function getMyNotificationPreferences(
  db: Database,
  context: AccessContext,
): Promise<(NotificationPreferences & { saved: boolean }) | null> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return null;
  return getGuardianNotificationPreferences(db, context.tenantId, guardianId);
}

export class NotAGuardianError extends Error {
  constructor() {
    super("This account is not linked to a parent in this institute.");
    this.name = "NotAGuardianError";
  }
}

export async function saveMyNotificationPreferences(
  db: Database,
  context: AccessContext,
  input: PreferencesInput,
): Promise<void> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) throw new NotAGuardianError();
  await saveGuardianNotificationPreferences(
    db,
    {
      tenantId: context.tenantId,
      guardianId,
      actorUserId: context.userId,
      requestId: context.requestId,
    },
    input,
  );
}
