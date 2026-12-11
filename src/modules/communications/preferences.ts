import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";

/**
 * Guardian notification preferences (Phase 21B, ADR-0028). STORED ONLY: nothing sends messages yet. Phase 25 must call
 * `getGuardianNotificationPreferences` before every message and respect channels, kinds and quiet hours.
 */
export type NotificationPreferences = {
  whatsappOptIn: boolean;
  smsOptIn: boolean;
  emailOptIn: boolean;
  noticesEnabled: boolean;
  attendanceEnabled: boolean;
  feesEnabled: boolean;
  /** "HH:MM", institute time. */
  quietHoursStart: string;
  quietHoursEnd: string;
};

/**
 * The defaults when a guardian has saved nothing (recorded in ADR-0028): every channel OFF (consent is never assumed),
 * every kind of message on (so turning a channel on carries everything), quiet from 21:00 to 07:00.
 */
export const DEFAULT_NOTIFICATION_PREFERENCES: Readonly<NotificationPreferences> =
  Object.freeze({
    whatsappOptIn: false,
    smsOptIn: false,
    emailOptIn: false,
    noticesEnabled: true,
    attendanceEnabled: true,
    feesEnabled: true,
    quietHoursStart: "21:00",
    quietHoursEnd: "07:00",
  });

const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM.");

export const preferencesSchema = z
  .object({
    whatsappOptIn: z.boolean(),
    smsOptIn: z.boolean(),
    emailOptIn: z.boolean(),
    noticesEnabled: z.boolean(),
    attendanceEnabled: z.boolean(),
    feesEnabled: z.boolean(),
    quietHoursStart: clock,
    quietHoursEnd: clock,
  })
  .refine((p) => p.quietHoursStart !== p.quietHoursEnd, {
    message: "Quiet hours need different start and end times.",
    path: ["quietHoursEnd"],
  });
export type PreferencesInput = z.input<typeof preferencesSchema>;

const p = schema.guardianNotificationPreferences;
const hhmm = (value: string) => value.slice(0, 5);

/** A guardian's saved preferences, or the defaults (`saved: false`). No permission check: callers check first. */
export async function getGuardianNotificationPreferences(
  db: DbExecutor,
  tenantId: string,
  guardianId: string,
): Promise<NotificationPreferences & { saved: boolean }> {
  const [row] = await db
    .select()
    .from(p)
    .where(and(eq(p.tenantId, tenantId), eq(p.guardianId, guardianId)));
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES, saved: false };
  return {
    whatsappOptIn: row.whatsappOptIn,
    smsOptIn: row.smsOptIn,
    emailOptIn: row.emailOptIn,
    noticesEnabled: row.noticesEnabled,
    attendanceEnabled: row.attendanceEnabled,
    feesEnabled: row.feesEnabled,
    quietHoursStart: hhmm(row.quietHoursStart),
    quietHoursEnd: hhmm(row.quietHoursEnd),
    saved: true,
  };
}

/**
 * Saves a guardian's preferences (insert or update) with an audit row of what changed. No permission check: the
 * parent-portal layer calls it for the signed-in guardian only.
 */
export async function saveGuardianNotificationPreferences(
  db: Database,
  scope: {
    tenantId: string;
    guardianId: string;
    actorUserId: string;
    requestId?: string;
  },
  input: PreferencesInput,
): Promise<void> {
  const data = preferencesSchema.parse(input);
  await db.transaction(async (tx) => {
    const before = await getGuardianNotificationPreferences(
      tx,
      scope.tenantId,
      scope.guardianId,
    );
    await tx
      .insert(p)
      .values({
        tenantId: scope.tenantId,
        guardianId: scope.guardianId,
        ...data,
        updatedByUserId: scope.actorUserId,
      })
      .onConflictDoUpdate({
        target: [p.tenantId, p.guardianId],
        set: {
          whatsappOptIn: sql`excluded.whatsapp_opt_in`,
          smsOptIn: sql`excluded.sms_opt_in`,
          emailOptIn: sql`excluded.email_opt_in`,
          noticesEnabled: sql`excluded.notices_enabled`,
          attendanceEnabled: sql`excluded.attendance_enabled`,
          feesEnabled: sql`excluded.fees_enabled`,
          quietHoursStart: sql`excluded.quiet_hours_start`,
          quietHoursEnd: sql`excluded.quiet_hours_end`,
          updatedByUserId: sql`excluded.updated_by_user_id`,
        },
      });
    const previousValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};
    for (const key of Object.keys(data) as (keyof typeof data)[]) {
      if (before[key] !== data[key]) {
        previousValues[key] = before[key];
        newValues[key] = data[key];
      }
    }
    await writeAuditLog(tx, {
      tenantId: scope.tenantId,
      actorUserId: scope.actorUserId,
      source: "app",
      action: "guardian.notification_preferences_saved",
      resourceType: "guardian",
      resourceId: scope.guardianId,
      previousValues,
      newValues,
      requestId: scope.requestId ?? null,
    });
  });
}
