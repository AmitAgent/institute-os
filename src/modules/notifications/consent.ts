import { and, eq } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { DbExecutor } from "@/modules/audit";
import {
  getGuardianNotificationPreferences,
  type NotificationPreferences,
} from "@/modules/communications/preferences";

/**
 * The consent gate (Phase 25B.1, ADR-0032): which of a student's guardians may get a fee receipt on WhatsApp, and why
 * not for the others. ALL must hold: the link is verified and active, the institute recorded consent on the link
 * (`may_receive_messages`), the link allows `fees`, and the guardian's own preferences have WhatsApp and fee messages
 * on. Called before every send, never cached.
 */
export type RecipientCheck = {
  guardianId: string;
  phone: string;
  preferences: NotificationPreferences;
  allowed: boolean;
  reason:
    | "ok"
    | "unverified"
    | "revoked"
    | "no_consent"
    | "no_fee_access"
    | "whatsapp_off"
    | "fees_off";
};

export async function checkReceiptRecipients(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
): Promise<RecipientCheck[]> {
  const sg = schema.studentGuardians;
  const g = schema.guardians;
  const links = await db
    .select({
      guardianId: sg.guardianId,
      phone: g.phone,
      verification: sg.verificationStatus,
      access: sg.accessStatus,
      consent: sg.mayReceiveMessages,
      areas: sg.permittedAccess,
    })
    .from(sg)
    .innerJoin(g, and(eq(g.tenantId, sg.tenantId), eq(g.id, sg.guardianId)))
    .where(and(eq(sg.tenantId, tenantId), eq(sg.studentId, studentId)));
  const result: RecipientCheck[] = [];
  for (const link of links) {
    const preferences = await getGuardianNotificationPreferences(
      db,
      tenantId,
      link.guardianId,
    );
    const reason: RecipientCheck["reason"] =
      link.verification !== "verified"
        ? "unverified"
        : link.access !== "active"
          ? "revoked"
          : !link.consent
            ? "no_consent"
            : !link.areas.includes("fees")
              ? "no_fee_access"
              : !preferences.whatsappOptIn
                ? "whatsapp_off"
                : !preferences.feesEnabled
                  ? "fees_off"
                  : "ok";
    result.push({
      guardianId: link.guardianId,
      phone: link.phone,
      preferences,
      allowed: reason === "ok",
      reason,
    });
  }
  return result;
}
