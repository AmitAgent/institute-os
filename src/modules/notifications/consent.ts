import { and, eq, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import type {
  NotificationChannel,
  NotificationEvent,
} from "@/lib/db/schema/notifications";
import type { DbExecutor } from "@/modules/audit";
import { getGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { resolveDelivery, type Decision } from "./resolver";
import { loadInstituteSettings, loadOptOuts } from "./settings";

/**
 * The consent gate (Phase 25B.1, rebuilt on the resolver in 26A; ADR-0032, ADR-0033): loads the facts about each of a
 * student's guardians and asks `resolveDelivery` what to do. Called before every send, never cached. It decides
 * nothing itself.
 */
export type RecipientCheck = {
  guardianId: string;
  phone: string;
  /** The guardian's parent-portal sign-in email while that access is active, else null. */
  email: string | null;
  decision: Decision;
  /** "ok" to send now, "quiet_hours" to send later, otherwise why not. */
  reason: string;
};

export async function checkRecipients(
  db: DbExecutor,
  input: {
    tenantId: string;
    studentId: string;
    event: NotificationEvent;
    channel: NotificationChannel;
    at: Date;
  },
): Promise<RecipientCheck[]> {
  const sg = schema.studentGuardians;
  const g = schema.guardians;
  const tm = schema.tenantMemberships;
  const u = schema.users;
  const links = await db
    .select({
      guardianId: sg.guardianId,
      phone: g.phone,
      email: u.email,
      verification: sg.verificationStatus,
      access: sg.accessStatus,
      consent: sg.mayReceiveMessages,
      areas: sg.permittedAccess,
    })
    .from(sg)
    .innerJoin(g, and(eq(g.tenantId, sg.tenantId), eq(g.id, sg.guardianId)))
    .leftJoin(
      tm,
      and(
        eq(tm.tenantId, g.tenantId),
        eq(tm.id, g.membershipId),
        eq(tm.status, "active"),
      ),
    )
    .leftJoin(u, eq(u.id, tm.userId))
    .where(
      and(eq(sg.tenantId, input.tenantId), eq(sg.studentId, input.studentId)),
    );
  if (links.length === 0) return [];
  const settings = await loadInstituteSettings(db, input.tenantId);
  const tz = await db.execute<{ timezone: string }>(
    sql`select timezone from tenant_settings where tenant_id = ${input.tenantId}`,
  );
  const timeZone = tz.rows[0]?.timezone ?? "Asia/Kolkata";
  const result: RecipientCheck[] = [];
  for (const link of links) {
    const decision = resolveDelivery({
      event: input.event,
      channel: input.channel,
      at: input.at,
      timeZone,
      institute: {
        channelEnabled: settings.switches[input.event][input.channel],
        remindersApproved: settings.remindersApprovedAt !== null,
        quietHoursStart: settings.quietHoursStart,
        quietHoursEnd: settings.quietHoursEnd,
      },
      link: {
        verified: link.verification === "verified",
        active: link.access === "active",
        consent: link.consent,
        areas: link.areas,
      },
      guardian: await getGuardianNotificationPreferences(
        db,
        input.tenantId,
        link.guardianId,
      ),
      optOuts: await loadOptOuts(db, input.tenantId, link.guardianId),
    });
    result.push({
      guardianId: link.guardianId,
      phone: link.phone,
      email: link.email ?? null,
      decision,
      reason:
        decision.kind === "send"
          ? "ok"
          : decision.kind === "defer"
            ? "quiet_hours"
            : decision.reason,
    });
  }
  return result;
}

/** The receipt case (Phase 25B.1). */
export function checkReceiptRecipients(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
  at: Date = new Date(),
): Promise<RecipientCheck[]> {
  return checkRecipients(db, {
    tenantId,
    studentId,
    event: "receipt",
    channel: "whatsapp",
    at,
  });
}
