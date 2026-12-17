import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  AbsenceAlertEvent,
  AbsenceMode,
  NotificationChannel,
} from "@/lib/db/schema";
import { NOTIFICATION_CHANNELS } from "@/lib/db/schema/notifications";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import { enqueueJob } from "@/jobs/runner";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { checkRecipients } from "@/modules/notifications/consent";
import { loadInstituteSettings } from "@/modules/notifications/settings";
import { canTeachGroup } from "@/modules/staff";
import { AttendanceSessionNotFoundError } from "./errors";
import { findSession, groupOf, loadAttendanceGroup } from "./sessions";

/**
 * Absence alerts (Phase 39, ADR-0047): a WhatsApp (or email) message to the guardians of each student marked ABSENT
 * on a submitted register. Late, leave and present never trigger one.
 *
 * - Who: `attendance.notify` AND either a teacher of the group on the register's date, or a reviewer
 *   (`attendance.review`) in its branch (owner and principal).
 * - When: the institute's `absence_mode`: `off` (nothing), `button` (the register's button and per-student buttons) or
 *   `auto` (also queued when the register is submitted).
 * - Once: one `absence_alerts` row per guardian, channel and key `absence:<session>:<enrollment>:<guardian>`; a second
 *   click finds the row and queues nothing. Only the per-student button resends, and only after the first one failed.
 * - Sending happens in the job runner, never in the request; the resolver decides again at send time.
 */
const ses = schema.attendanceSessions;
const rec = schema.attendanceRecords;
const al = schema.absenceAlerts;
const en = schema.studentEnrollments;
const jobs = schema.notificationJobs;
const dl = schema.notificationDeliveries;

export class AbsenceAlertsRefusedError extends Error {
  constructor(
    readonly reason:
      "mode_off" | "not_submitted" | "no_absent" | "not_absent" | "no_channel",
  ) {
    super(
      {
        mode_off:
          "Absence messages are off for this institute. The owner can turn them on in Messages.",
        not_submitted: "Submit the attendance first.",
        no_absent: "Nobody is marked absent in this register.",
        not_absent: "That student is not marked absent.",
        no_channel:
          "Absence messages are not switched on for WhatsApp or email. Turn them on in Messages.",
      }[reason],
    );
    this.name = "AbsenceAlertsRefusedError";
  }
}

/** The approved wording (template variables only; the provider holds the same text). */
export const ABSENCE_TEMPLATE_HI =
  "{student} आज {date} को {group} की कक्षा में अनुपस्थित रहे। — {institute}";
export const ABSENCE_TEMPLATE_EN =
  "{student} was absent from {group} today, {date}. — {institute}";
export const ABSENCE_CORRECTED_TEMPLATE_HI =
  "{student} {date} को {group} की कक्षा में उपस्थित थे। पहले भेजा गया अनुपस्थिति संदेश गलत था। — {institute}";
export const ABSENCE_CORRECTED_TEMPLATE_EN =
  "Correction: {student} was present in {group} on {date}. Please ignore the earlier absence message. — {institute}";

export function fillAbsenceTemplate(
  template: string,
  v: { student: string; date: string; group: string; institute: string },
): string {
  return template
    .replace("{student}", v.student)
    .replace("{date}", v.date)
    .replace("{group}", v.group)
    .replace("{institute}", v.institute);
}

export const absenceKey = (
  sessionId: string,
  enrollmentId: string,
  guardianId: string,
) => `absence:${sessionId}:${enrollmentId}:${guardianId}`;

type Session = NonNullable<Awaited<ReturnType<typeof findSession>>>;

/** May this person send absence alerts for this register? */
async function mayNotify(
  db: Database,
  context: AccessContext,
  session: Session,
): Promise<boolean> {
  if (!can(context, "attendance.notify")) return false;
  if (
    can(context, "attendance.review") &&
    canAccessBranch(context, session.branchId)
  )
    return true;
  return canTeachGroup(db, context, groupOf(session), session.sessionDate);
}

async function absenceMode(
  db: DbExecutor,
  tenantId: string,
): Promise<AbsenceMode> {
  const [row] = await db
    .select({ mode: schema.notificationSettings.absenceMode })
    .from(schema.notificationSettings)
    .where(eq(schema.notificationSettings.tenantId, tenantId));
  return row?.mode ?? "off";
}

async function enabledChannels(
  db: DbExecutor,
  tenantId: string,
  event: AbsenceAlertEvent,
): Promise<NotificationChannel[]> {
  const settings = await loadInstituteSettings(db, tenantId);
  return NOTIFICATION_CHANNELS.filter((c) => settings.switches[event][c]);
}

type AbsentRow = { recordId: string; enrollmentId: string; studentId: string };

async function absentRows(
  db: DbExecutor,
  tenantId: string,
  sessionId: string,
  enrollmentId?: string,
): Promise<AbsentRow[]> {
  return db
    .select({
      recordId: rec.id,
      enrollmentId: rec.enrollmentId,
      studentId: en.studentId,
    })
    .from(rec)
    .innerJoin(
      en,
      and(eq(en.tenantId, rec.tenantId), eq(en.id, rec.enrollmentId)),
    )
    .where(
      and(
        eq(rec.tenantId, tenantId),
        eq(rec.sessionId, sessionId),
        eq(rec.status, "absent"),
        enrollmentId ? eq(rec.enrollmentId, enrollmentId) : undefined,
      ),
    )
    .orderBy(asc(rec.enrollmentId));
}

export type QueueResult = { queued: number; skipped: number; already: number };

/**
 * Creates the alert rows and jobs for some absent records, for every guardian of each student, on each channel the
 * institute has on for the event. No permission check: callers check first. Runs inside the caller's transaction.
 *
 * `resendFailed`: a row whose job failed gets a fresh job (the per-student button); otherwise an existing row is
 * left alone, except a skipped one, which is decided again (the guardian may have opted back in).
 */
async function queueAlerts(
  tx: DbExecutor,
  input: {
    tenantId: string;
    userId: string;
    sessionId: string;
    event: AbsenceAlertEvent;
    rows: (AbsentRow & { correctionId?: string })[];
    channels: NotificationChannel[];
    onlyGuardians?: Map<string, Set<string>>;
    resendFailed?: boolean;
  },
): Promise<QueueResult> {
  const result: QueueResult = { queued: 0, skipped: 0, already: 0 };
  const at = new Date();
  for (const row of input.rows) {
    for (const channel of input.channels) {
      const recipients = await checkRecipients(tx, {
        tenantId: input.tenantId,
        studentId: row.studentId,
        event: input.event,
        channel,
        at,
      });
      for (const r of recipients) {
        const only = input.onlyGuardians?.get(row.recordId);
        if (only && !only.has(r.guardianId)) continue;
        let skipReason: string | null =
          r.decision.kind === "skip" ? r.decision.reason : null;
        if (!skipReason && channel === "whatsapp" && !toWhatsAppNumber(r.phone))
          skipReason = "no_whatsapp_number";
        if (!skipReason && channel === "email" && !r.email)
          skipReason = "no_email";
        const key =
          input.event === "absence"
            ? absenceKey(input.sessionId, row.enrollmentId, r.guardianId)
            : `absence_corrected:${row.correctionId}:${r.guardianId}`;
        const enqueue = (idempotencyKey: string, alertId: string) =>
          enqueueJob(tx, {
            tenantId: input.tenantId,
            event: input.event,
            channel,
            resourceType: "absence_alert",
            resourceId: alertId,
            idempotencyKey,
            createdByUserId: input.userId,
          });
        const [created] = await tx
          .insert(al)
          .values({
            tenantId: input.tenantId,
            sessionId: input.sessionId,
            recordId: row.recordId,
            enrollmentId: row.enrollmentId,
            studentId: row.studentId,
            guardianId: r.guardianId,
            event: input.event,
            channel,
            correctionId: row.correctionId ?? null,
            idempotencyKey: key,
            status: "skipped",
            skipReason: skipReason ?? "pending",
            createdByUserId: input.userId,
          })
          .onConflictDoNothing({
            target: [al.tenantId, al.event, al.channel, al.idempotencyKey],
          })
          .returning({ id: al.id });
        if (created) {
          if (skipReason) {
            result.skipped += 1;
            continue;
          }
          const job = await enqueue(key, created.id);
          await tx
            .update(al)
            .set({ status: "queued", skipReason: null, jobId: job.id })
            .where(eq(al.id, created.id));
          result.queued += 1;
          continue;
        }
        const [existing] = await tx
          .select({
            id: al.id,
            status: al.status,
            jobStatus: jobs.status,
            deliveryStatus: dl.status,
          })
          .from(al)
          .leftJoin(
            jobs,
            and(eq(jobs.tenantId, al.tenantId), eq(jobs.id, al.jobId)),
          )
          .leftJoin(
            dl,
            and(
              eq(dl.tenantId, al.tenantId),
              eq(dl.jobId, al.jobId),
              eq(dl.guardianId, al.guardianId),
            ),
          )
          .where(
            and(
              eq(al.tenantId, input.tenantId),
              eq(al.event, input.event),
              eq(al.channel, channel),
              eq(al.idempotencyKey, key),
            ),
          )
          .for("update", { of: al });
        if (!existing) continue;
        // Failed: the delivery failed, or the job ended without delivering to this guardian.
        const failed =
          existing.status === "queued" &&
          (existing.deliveryStatus === "failed" ||
            (!existing.deliveryStatus &&
              (existing.jobStatus === "failed" ||
                existing.jobStatus === "cancelled" ||
                existing.jobStatus === "succeeded")));
        const retry =
          existing.status === "skipped" || (input.resendFailed && failed);
        if (!retry) {
          result.already += 1;
          continue;
        }
        if (skipReason) {
          if (existing.status === "skipped")
            await tx
              .update(al)
              .set({ skipReason })
              .where(eq(al.id, existing.id));
          result.skipped += 1;
          continue;
        }
        const job = await enqueue(
          existing.status === "skipped" ? key : `resend:${randomUUID()}`,
          existing.id,
        );
        await tx
          .update(al)
          .set({ status: "queued", skipReason: null, jobId: job.id })
          .where(eq(al.id, existing.id));
        result.queued += 1;
      }
    }
  }
  return result;
}

const idSchema = z.uuid();

/**
 * The register's button (all absent students) or a per-student button (`enrollmentId`). Needs a submitted register,
 * `absence_mode` not `off`, and at least one channel on. Stamps the register with who sent the first alerts and when.
 */
export async function sendAbsenceAlerts(
  db: Database,
  context: AccessContext,
  sessionId: string,
  options: { enrollmentId?: string } = {},
): Promise<QueueResult> {
  assertCan(context, "attendance.notify");
  if (options.enrollmentId && !idSchema.safeParse(options.enrollmentId).success)
    throw new AbsenceAlertsRefusedError("not_absent");
  const session = await findSession(db, context.tenantId, sessionId);
  if (!session || !(await mayNotify(db, context, session)))
    throw new AttendanceSessionNotFoundError();
  return db.transaction(async (tx) => {
    const locked = await findSession(
      tx,
      context.tenantId,
      session.id,
      "update",
    );
    if (!locked) throw new AttendanceSessionNotFoundError();
    if (locked.status !== "submitted")
      throw new AbsenceAlertsRefusedError("not_submitted");
    if ((await absenceMode(tx, context.tenantId)) === "off")
      throw new AbsenceAlertsRefusedError("mode_off");
    const channels = await enabledChannels(tx, context.tenantId, "absence");
    if (channels.length === 0)
      throw new AbsenceAlertsRefusedError("no_channel");
    const rows = await absentRows(
      tx,
      context.tenantId,
      locked.id,
      options.enrollmentId,
    );
    if (rows.length === 0)
      throw new AbsenceAlertsRefusedError(
        options.enrollmentId ? "not_absent" : "no_absent",
      );
    const result = await queueAlerts(tx, {
      tenantId: context.tenantId,
      userId: context.userId,
      sessionId: locked.id,
      event: "absence",
      rows,
      channels,
      resendFailed: !!options.enrollmentId,
    });
    await tx
      .update(ses)
      .set({
        absenceAlertsSentAt: sql`coalesce(${ses.absenceAlertsSentAt}, now())`,
        absenceAlertsSentByUserId: sql`coalesce(${ses.absenceAlertsSentByUserId}, ${context.userId}::uuid)`,
      })
      .where(and(eq(ses.tenantId, context.tenantId), eq(ses.id, locked.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: options.enrollmentId
        ? "attendance.absence_alert_sent"
        : "attendance.absence_alerts_sent",
      resourceType: "attendance_session",
      resourceId: locked.id,
      newValues: {
        ...result,
        channels,
        ...(options.enrollmentId
          ? { enrollmentId: options.enrollmentId }
          : { absent: rows.length }),
      },
      requestId: context.requestId ?? null,
    });
    return result;
  });
}

/**
 * Called inside the submit transaction when the institute's mode is `auto`, in a savepoint: if queuing ever failed,
 * only the savepoint rolls back and the attendance still submits. The submitter is the actor.
 */
export async function queueAbsenceAlertsOnSubmit(
  tx: DbExecutor & Pick<Database, "transaction">,
  input: { tenantId: string; userId: string; sessionId: string },
): Promise<QueueResult | null> {
  try {
    return await tx.transaction(async (savepoint) => {
      if ((await absenceMode(savepoint, input.tenantId)) !== "auto")
        return null;
      const channels = await enabledChannels(
        savepoint,
        input.tenantId,
        "absence",
      );
      const rows = await absentRows(savepoint, input.tenantId, input.sessionId);
      if (channels.length === 0 || rows.length === 0) return null;
      const result = await queueAlerts(savepoint, {
        ...input,
        event: "absence",
        rows,
        channels,
      });
      await savepoint
        .update(ses)
        .set({
          absenceAlertsSentAt: sql`now()`,
          absenceAlertsSentByUserId: input.userId,
        })
        .where(
          and(eq(ses.tenantId, input.tenantId), eq(ses.id, input.sessionId)),
        );
      await writeAuditLog(savepoint, {
        tenantId: input.tenantId,
        actorUserId: input.userId,
        source: "app",
        action: "attendance.absence_alerts_sent",
        resourceType: "attendance_session",
        resourceId: input.sessionId,
        newValues: { ...result, channels, absent: rows.length, auto: true },
      });
      return result;
    });
  } catch (error) {
    // Only the kind of error: never the message, which may carry data.
    console.error("[attendance] absence alerts not queued", {
      kind: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}

/**
 * After a correction from absent to present: tells each guardian who was sent the absence alert (queued, not
 * skipped) that it was wrong, on each channel the institute has on for `absence_corrected` (off by default).
 * In a savepoint inside the correction's transaction; a failure never undoes the correction.
 */
export async function queueAbsenceCorrection(
  tx: DbExecutor & Pick<Database, "transaction">,
  input: {
    tenantId: string;
    userId: string;
    recordId: string;
    correctionId: string;
  },
): Promise<QueueResult | null> {
  try {
    return await tx.transaction(async (savepoint) => {
      const told = await savepoint
        .select({
          sessionId: al.sessionId,
          enrollmentId: al.enrollmentId,
          studentId: al.studentId,
          guardianId: al.guardianId,
        })
        .from(al)
        .where(
          and(
            eq(al.tenantId, input.tenantId),
            eq(al.recordId, input.recordId),
            eq(al.event, "absence"),
            eq(al.status, "queued"),
          ),
        );
      if (told.length === 0) return null;
      const channels = await enabledChannels(
        savepoint,
        input.tenantId,
        "absence_corrected",
      );
      if (channels.length === 0) return null;
      const first = told[0]!;
      return queueAlerts(savepoint, {
        tenantId: input.tenantId,
        userId: input.userId,
        sessionId: first.sessionId,
        event: "absence_corrected",
        rows: [
          {
            recordId: input.recordId,
            enrollmentId: first.enrollmentId,
            studentId: first.studentId,
            correctionId: input.correctionId,
          },
        ],
        channels,
        onlyGuardians: new Map([
          [input.recordId, new Set(told.map((t) => t.guardianId))],
        ]),
      });
    });
  } catch (error) {
    console.error("[attendance] absence correction not queued", {
      kind: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}

export type AbsenceAlertState =
  | "queued"
  | "sent"
  | "delivered"
  | "failed"
  | "opted_out"
  | "no_whatsapp_number"
  | "not_sent";

export type AbsenceAlertLine = {
  guardianName: string;
  channel: NotificationChannel;
  event: AbsenceAlertEvent;
  state: AbsenceAlertState;
  /** The skip or failure code, for "not sent" and "failed". */
  reason: string | null;
};

export type AbsencePanel = {
  mode: AbsenceMode;
  channels: NotificationChannel[];
  /** May this person press the buttons (permission, scope, mode on, register submitted)? */
  canSend: boolean;
  absent: { enrollmentId: string; fullName: string }[];
  sentAt: Date | null;
  sentBy: string | null;
  preview: string;
  lines: Record<string, AbsenceAlertLine[]>;
};

export function alertState(row: {
  status: string;
  skipReason: string | null;
  jobStatus: string | null;
  jobError: string | null;
  deliveryStatus: string | null;
  deliveryError: string | null;
}): { state: AbsenceAlertState; reason: string | null } {
  if (row.status === "skipped") {
    if (row.skipReason === "opted_out")
      return { state: "opted_out", reason: null };
    if (row.skipReason === "no_whatsapp_number")
      return { state: "no_whatsapp_number", reason: null };
    return { state: "not_sent", reason: row.skipReason };
  }
  switch (row.deliveryStatus) {
    case "delivered":
    case "read":
      return { state: "delivered", reason: null };
    case "queued":
    case "sent":
      return { state: "sent", reason: null };
    case "failed":
      return { state: "failed", reason: row.deliveryError };
  }
  if (row.jobStatus === "failed" || row.jobStatus === "cancelled")
    return { state: "failed", reason: row.jobError };
  if (row.jobStatus === "succeeded") return { state: "sent", reason: null };
  return { state: "queued", reason: null };
}

/**
 * What the register shows about absence alerts, or null when the person may not read this register's alerts
 * (`attendance.read` and the same reading rule as the register). Names only; never phone numbers.
 */
export async function getAbsencePanel(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<AbsencePanel | null> {
  if (!can(context, "attendance.read")) return null;
  const session = await findSession(db, context.tenantId, sessionId);
  if (!session) return null;
  const teaches = await canTeachGroup(
    db,
    context,
    groupOf(session),
    session.sessionDate,
  );
  const reviews =
    can(context, "attendance.review") &&
    canAccessBranch(context, session.branchId);
  if (!teaches && !reviews) return null;

  const mode = await absenceMode(db, context.tenantId);
  const channels = await enabledChannels(db, context.tenantId, "absence");
  const absent = await db
    .select({
      enrollmentId: rec.enrollmentId,
      fullName: schema.students.fullName,
    })
    .from(rec)
    .innerJoin(
      en,
      and(eq(en.tenantId, rec.tenantId), eq(en.id, rec.enrollmentId)),
    )
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, en.tenantId),
        eq(schema.students.id, en.studentId),
      ),
    )
    .where(
      and(
        eq(rec.tenantId, context.tenantId),
        eq(rec.sessionId, session.id),
        eq(rec.status, "absent"),
      ),
    )
    .orderBy(asc(schema.students.fullName));
  const g = schema.guardians;
  const rows = await db
    .select({
      enrollmentId: al.enrollmentId,
      guardianName: g.fullName,
      channel: al.channel,
      event: al.event,
      status: al.status,
      skipReason: al.skipReason,
      jobStatus: jobs.status,
      jobError: jobs.lastErrorCode,
      deliveryStatus: dl.status,
      deliveryError: dl.errorCode,
    })
    .from(al)
    .innerJoin(g, and(eq(g.tenantId, al.tenantId), eq(g.id, al.guardianId)))
    .leftJoin(jobs, and(eq(jobs.tenantId, al.tenantId), eq(jobs.id, al.jobId)))
    .leftJoin(
      dl,
      and(
        eq(dl.tenantId, al.tenantId),
        eq(dl.jobId, al.jobId),
        eq(dl.guardianId, al.guardianId),
      ),
    )
    .where(and(eq(al.tenantId, context.tenantId), eq(al.sessionId, session.id)))
    .orderBy(asc(al.event), asc(g.fullName), asc(al.channel));
  const lines: Record<string, AbsenceAlertLine[]> = {};
  for (const row of rows) {
    (lines[row.enrollmentId] ??= []).push({
      guardianName: row.guardianName,
      channel: row.channel as NotificationChannel,
      event: row.event,
      ...alertState(row),
    });
  }
  const [stamp] =
    session.status === "submitted"
      ? await db
          .select({
            at: ses.absenceAlertsSentAt,
            by: schema.users.name,
          })
          .from(ses)
          .leftJoin(
            schema.users,
            eq(schema.users.id, ses.absenceAlertsSentByUserId),
          )
          .where(
            and(eq(ses.tenantId, context.tenantId), eq(ses.id, session.id)),
          )
      : [];
  const info = await loadAttendanceGroup(
    db,
    context.tenantId,
    groupOf(session),
  );
  const [tenant] = await db
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, context.tenantId));
  const canSend =
    session.status === "submitted" &&
    mode !== "off" &&
    channels.length > 0 &&
    (await mayNotify(db, context, session));
  return {
    mode,
    channels,
    canSend,
    absent,
    sentAt: stamp?.at ?? null,
    sentBy: stamp?.at ? (stamp.by ?? null) : null,
    preview: fillAbsenceTemplate(ABSENCE_TEMPLATE_HI, {
      student: absent[0]?.fullName ?? "{student}",
      date: formatAlertDate(session.sessionDate),
      group: info?.label ?? "",
      institute: tenant?.name ?? "",
    }),
    lines,
  };
}

/** The date as the message shows it, e.g. "17 Dec 2026". */
export function formatAlertDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Alert rows of a session for tests and the delivery screens. No permission check. */
export async function listSessionAlertRows(
  db: DbExecutor,
  tenantId: string,
  sessionId: string,
) {
  return db
    .select()
    .from(al)
    .where(and(eq(al.tenantId, tenantId), eq(al.sessionId, sessionId)))
    .orderBy(asc(al.createdAt));
}
