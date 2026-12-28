import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  ABSENCE_MODES,
  NOTIFICATION_CHANNELS,
  type AbsenceMode,
  NOTIFICATION_EVENTS,
  OPT_OUT_CHANNELS,
  type NotificationChannel,
  type NotificationEvent,
  type OptOutChannel,
  type ReminderInterval,
} from "@/lib/db/schema/notifications";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { EVENT_CHANNEL_DEFAULTS } from "./resolver";

/**
 * Institute notification settings and opt-outs (Phase 26A, ADR-0033). Reads without a context are for the job
 * handlers (which run with no user) and take the institute id from the job; every screen goes through the checked
 * functions below.
 */
const ns = schema.notificationSettings;
const ec = schema.notificationEventChannels;
const oo = schema.notificationOptOuts;

export type Switches = Record<
  NotificationEvent,
  Record<NotificationChannel, boolean>
>;

export type InstituteNotificationSettings = {
  quietHoursStart: string;
  quietHoursEnd: string;
  remindersApprovedAt: Date | null;
  absenceMode: AbsenceMode;
  reminderEvery: ReminderInterval;
  reminderFirstAfterDays: number;
  switches: Switches;
  saved: boolean;
};

const hhmm = (value: string) => value.slice(0, 5);

/** The institute's settings, or the defaults. No permission check: job handlers and checked readers call it. */
export async function loadInstituteSettings(
  db: DbExecutor,
  tenantId: string,
): Promise<InstituteNotificationSettings> {
  const [row] = await db.select().from(ns).where(eq(ns.tenantId, tenantId));
  const rows = await db
    .select({ event: ec.event, channel: ec.channel, enabled: ec.enabled })
    .from(ec)
    .where(eq(ec.tenantId, tenantId));
  const switches = structuredClone(EVENT_CHANNEL_DEFAULTS) as Switches;
  for (const r of rows)
    switches[r.event as NotificationEvent][r.channel as NotificationChannel] =
      r.enabled;
  return {
    quietHoursStart: row ? hhmm(row.quietHoursStart) : "21:00",
    quietHoursEnd: row ? hhmm(row.quietHoursEnd) : "07:00",
    remindersApprovedAt: row?.remindersApprovedAt ?? null,
    absenceMode: row?.absenceMode ?? "off",
    reminderEvery: row?.reminderEvery ?? "week",
    reminderFirstAfterDays: row?.reminderFirstAfterDays ?? 1,
    switches,
    saved: !!row,
  };
}

/** Live opt-outs of a guardian. No permission check (job handlers). */
export async function loadOptOuts(
  db: DbExecutor,
  tenantId: string,
  guardianId: string,
): Promise<OptOutChannel[]> {
  const rows = await db
    .select({ channel: oo.channel })
    .from(oo)
    .where(
      and(
        eq(oo.tenantId, tenantId),
        eq(oo.guardianId, guardianId),
        isNull(oo.withdrawnAt),
      ),
    );
  return rows.map((r) => r.channel);
}

export async function getNotificationSettings(
  db: Database,
  context: AccessContext,
): Promise<InstituteNotificationSettings> {
  assertCan(context, "messages.read");
  return loadInstituteSettings(db, context.tenantId);
}

const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM.");

export const settingsSchema = z
  .object({
    quietHoursStart: clock,
    quietHoursEnd: clock,
    /** Phase 39. Left out: unchanged. */
    absenceMode: z.enum(ABSENCE_MODES).optional(),
    switches: z.object(
      Object.fromEntries(
        NOTIFICATION_EVENTS.map((e) => [
          e,
          z.object(
            Object.fromEntries(
              NOTIFICATION_CHANNELS.map((c) => [c, z.boolean()]),
            ) as Record<NotificationChannel, z.ZodBoolean>,
          ),
        ]),
      ) as Record<
        NotificationEvent,
        z.ZodObject<Record<NotificationChannel, z.ZodBoolean>>
      >,
    ),
  })
  .refine((v) => v.quietHoursStart !== v.quietHoursEnd, {
    message: "Quiet hours need different start and end times.",
    path: ["quietHoursEnd"],
  });
export type SettingsInput = z.input<typeof settingsSchema>;

/** Saves quiet hours and every switch (`messages.manage`), audited with what changed. Does not approve reminders. */
export async function saveNotificationSettings(
  db: Database,
  context: AccessContext,
  input: SettingsInput,
): Promise<void> {
  assertCan(context, "messages.manage");
  const data = settingsSchema.parse(input);
  await db.transaction(async (tx) => {
    const before = await loadInstituteSettings(tx, context.tenantId);
    const absenceMode = data.absenceMode ?? before.absenceMode;
    await tx
      .insert(ns)
      .values({
        tenantId: context.tenantId,
        quietHoursStart: data.quietHoursStart,
        quietHoursEnd: data.quietHoursEnd,
        absenceMode,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: ns.tenantId,
        set: {
          quietHoursStart: data.quietHoursStart,
          quietHoursEnd: data.quietHoursEnd,
          absenceMode,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    const changed: string[] = [];
    for (const event of NOTIFICATION_EVENTS)
      for (const channel of NOTIFICATION_CHANNELS) {
        const enabled = data.switches[event][channel];
        if (before.switches[event][channel] !== enabled)
          changed.push(`${event}.${channel}=${enabled ? "on" : "off"}`);
        await tx
          .insert(ec)
          .values({
            tenantId: context.tenantId,
            event,
            channel,
            enabled,
            updatedByUserId: context.userId,
          })
          .onConflictDoUpdate({
            target: [ec.tenantId, ec.event, ec.channel],
            set: {
              enabled,
              updatedByUserId: context.userId,
              updatedAt: new Date(),
            },
          });
      }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "notification_settings.saved",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: {
        quietHours: `${before.quietHoursStart}-${before.quietHoursEnd}`,
        absenceMode: before.absenceMode,
      },
      newValues: {
        quietHours: `${data.quietHoursStart}-${data.quietHoursEnd}`,
        absenceMode,
        switches: changed,
      },
    });
  });
}

// --------------------------------------------------------------- opt-outs

export class OptOutError extends Error {
  constructor(readonly reason: "not_found" | "already" | "withdrawn") {
    super(`opt-out: ${reason}`);
    this.name = "OptOutError";
  }
}

const optOutSchema = z.object({
  guardianId: z.uuid(),
  channel: z.enum(OPT_OUT_CHANNELS),
  reason: z
    .string()
    .trim()
    .max(300, "Keep the note under 300 characters.")
    .transform((v) => (v === "" ? null : v)),
});

/**
 * Records that a guardian does not want messages (`messages.manage`): on one channel or all. Takes effect on the next
 * send, whatever any setting or preference says. Audited. A second live opt-out for the same channel is refused.
 */
export async function recordOptOut(
  db: Database,
  context: AccessContext,
  input: z.input<typeof optOutSchema>,
): Promise<{ id: string }> {
  assertCan(context, "messages.manage");
  const data = optOutSchema.parse(input);
  return db.transaction(async (tx) => {
    const g = schema.guardians;
    const [guardian] = await tx
      .select({ id: g.id })
      .from(g)
      .where(and(eq(g.tenantId, context.tenantId), eq(g.id, data.guardianId)));
    if (!guardian) throw new OptOutError("not_found");
    const [created] = await tx
      .insert(oo)
      .values({
        tenantId: context.tenantId,
        guardianId: guardian.id,
        channel: data.channel,
        source: "staff",
        reason: data.reason,
        recordedByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: oo.id });
    if (!created) throw new OptOutError("already");
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "notification_opt_out.recorded",
      resourceType: "guardian",
      resourceId: guardian.id,
      newValues: { channel: data.channel, optOutId: created.id },
    });
    return created;
  });
}

/** Withdraws a live opt-out (`messages.manage`), for example when the guardian asks for messages again. Audited. */
export async function withdrawOptOut(
  db: Database,
  context: AccessContext,
  optOutId: string,
): Promise<void> {
  assertCan(context, "messages.manage");
  if (!z.uuid().safeParse(optOutId).success) throw new OptOutError("not_found");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: oo.id,
        guardianId: oo.guardianId,
        channel: oo.channel,
        withdrawnAt: oo.withdrawnAt,
      })
      .from(oo)
      .where(and(eq(oo.tenantId, context.tenantId), eq(oo.id, optOutId)))
      .for("update");
    if (!row) throw new OptOutError("not_found");
    if (row.withdrawnAt) throw new OptOutError("withdrawn");
    await tx
      .update(oo)
      .set({
        withdrawnAt: new Date(),
        withdrawnByUserId: context.userId,
        updatedAt: new Date(),
      })
      .where(eq(oo.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "notification_opt_out.withdrawn",
      resourceType: "guardian",
      resourceId: row.guardianId,
      newValues: { channel: row.channel, optOutId: row.id },
    });
  });
}

export type OptOutView = {
  id: string;
  guardianId: string;
  guardianName: string;
  channel: OptOutChannel;
  source: string;
  reason: string | null;
  createdAt: Date;
  withdrawnAt: Date | null;
};

/** Opt-outs, live first then newest (`messages.read`). Optionally one guardian's. */
export async function listOptOuts(
  db: Database,
  context: AccessContext,
  guardianId?: string,
): Promise<OptOutView[]> {
  assertCan(context, "messages.read");
  const g = schema.guardians;
  return db
    .select({
      id: oo.id,
      guardianId: oo.guardianId,
      guardianName: g.fullName,
      channel: oo.channel,
      source: oo.source,
      reason: oo.reason,
      createdAt: oo.createdAt,
      withdrawnAt: oo.withdrawnAt,
    })
    .from(oo)
    .innerJoin(g, and(eq(g.tenantId, oo.tenantId), eq(g.id, oo.guardianId)))
    .where(
      and(
        eq(oo.tenantId, context.tenantId),
        guardianId && z.uuid().safeParse(guardianId).success
          ? eq(oo.guardianId, guardianId)
          : undefined,
      ),
    )
    .orderBy(desc(isNull(oo.withdrawnAt)), desc(oo.createdAt))
    .limit(200);
}
