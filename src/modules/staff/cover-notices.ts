import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { NotificationChannel } from "@/lib/db/schema";
import { NOTIFICATION_CHANNELS } from "@/lib/db/schema/notifications";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import { enqueueJob } from "@/jobs/runner";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { checkRecipients } from "@/modules/notifications/consent";
import { loadInstituteSettings } from "@/modules/notifications/settings";
import { institutionToday } from "./assignments";

/**
 * Class cover messages (Phase 50, ADR-0058): tells the guardians of each student in a group that a substitute takes
 * the class during a teacher's approved leave.
 *
 * - Who: `leave.decide` in the substitute assignment's branch (the same people who assign substitutes).
 * - When: only on the button, and only while the cover is live (not ended, leave still approved, last day not past).
 * - What: the student, the class and subject, the dates and the substitute's name. Never the absent teacher's name or
 *   the reason for the leave.
 * - Once: one `class_cover_notices` row per guardian, channel and key `class_cover:<assignment>:<student>:<guardian>`.
 *   Pressing again queues nothing for anyone already queued; a guardian skipped earlier is decided again.
 * - Sending happens in the job runner; the resolver decides again at send time (event `class_cover`, area `notices`).
 */
const ta = schema.teacherAssignments;
const lr = schema.leaveRequests;
const cn = schema.classCoverNotices;
const en = schema.studentEnrollments;
const jobs = schema.notificationJobs;
const dl = schema.notificationDeliveries;

export class CoverNoticeError extends Error {
  constructor(readonly reason: "not_found" | "over" | "no_channel" | "empty") {
    super(
      {
        not_found:
          "That substitute is not assigned any more, or the leave is no longer approved.",
        over: "This cover has already ended.",
        no_channel:
          "Class cover messages are not switched on for WhatsApp or email. The owner can turn them on in Messages.",
        empty: "No student is currently in this class.",
      }[reason],
    );
    this.name = "CoverNoticeError";
  }
}

/** The approved wording (template variables only; the provider holds the same text). */
export const CLASS_COVER_TEMPLATE_HI =
  "{student} की {class} की कक्षा {dates} को {substitute} लेंगे। — {institute}";
export const CLASS_COVER_TEMPLATE_EN =
  "{substitute} will take {student}'s {class} class on {dates}. — {institute}";

export function fillCoverTemplate(
  template: string,
  v: {
    student: string;
    class: string;
    dates: string;
    substitute: string;
    institute: string;
  },
): string {
  return template
    .replace("{student}", v.student)
    .replace("{class}", v.class)
    .replace("{dates}", v.dates)
    .replace("{substitute}", v.substitute)
    .replace("{institute}", v.institute);
}

export const coverNoticeKey = (
  assignmentId: string,
  studentId: string,
  guardianId: string,
) => `class_cover:${assignmentId}:${studentId}:${guardianId}`;

/** "21 Dec 2026", or "21 Dec 2026 – 23 Dec 2026". */
export function formatCoverDates(startsOn: string, endsOn: string): string {
  const one = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    if (!y || !m || !d) return day;
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(y, m - 1, d)));
  };
  return startsOn === endsOn
    ? one(startsOn)
    : `${one(startsOn)} – ${one(endsOn)}`;
}

export type LiveCover = {
  id: string;
  branchId: string;
  sectionId: string | null;
  batchId: string | null;
  startsOn: string;
  endsOn: string;
  substituteName: string;
  className: string;
};

/**
 * A substitute assignment that still counts: not ended, its leave approved (it may be past). The class label is the class and section (or batch), then the subject. No permission check.
 */
export async function liveCover(
  db: DbExecutor,
  tenantId: string,
  assignmentId: string,
): Promise<LiveCover | null> {
  const rows = await db.execute<{
    id: string;
    branch_id: string;
    section_id: string | null;
    batch_id: string | null;
    starts_on: string;
    ends_on: string;
    substitute_name: string;
    class_name: string;
  }>(sql`
    select a.id, a.branch_id, a.section_id, a.batch_id, a.starts_on::text, a.ends_on::text,
      s.full_name as substitute_name,
      trim(coalesce(c.name || ' ' || sec.name, b.name, '') || coalesce(' ' || subj.name, '')) as class_name
    from ${ta} a
    join ${lr} l on l.tenant_id = a.tenant_id and l.id = a.leave_request_id and l.status = 'approved'
    join staff s on s.tenant_id = a.tenant_id and s.id = a.staff_id
    left join school_sections sec on sec.tenant_id = a.tenant_id and sec.id = a.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
    left join subjects subj on subj.tenant_id = a.tenant_id and subj.id = a.subject_id
    where a.tenant_id = ${tenantId} and a.id = ${assignmentId}
      and a.kind = 'substitute' and a.ended_at is null and a.ends_on is not null`);
  const r = rows.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    branchId: r.branch_id,
    sectionId: r.section_id,
    batchId: r.batch_id,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    substituteName: r.substitute_name,
    className: r.class_name,
  };
}

/** Students currently in the cover's section or batch (active enrollments, current placement or batch). */
async function studentsOf(
  db: DbExecutor,
  tenantId: string,
  cover: Pick<LiveCover, "sectionId" | "batchId">,
): Promise<string[]> {
  if (cover.sectionId) {
    const pl = schema.enrollmentPlacements;
    const rows = await db
      .selectDistinct({ studentId: en.studentId })
      .from(pl)
      .innerJoin(
        en,
        and(eq(en.tenantId, pl.tenantId), eq(en.id, pl.enrollmentId)),
      )
      .where(
        and(
          eq(pl.tenantId, tenantId),
          eq(pl.sectionId, cover.sectionId),
          isNull(pl.endedAt),
          eq(en.status, "active"),
        ),
      )
      .orderBy(asc(en.studentId));
    return rows.map((r) => r.studentId);
  }
  if (!cover.batchId) return [];
  const eba = schema.enrollmentBatchAssignments;
  const rows = await db
    .selectDistinct({ studentId: en.studentId })
    .from(eba)
    .innerJoin(
      en,
      and(eq(en.tenantId, eba.tenantId), eq(en.id, eba.enrollmentId)),
    )
    .where(
      and(
        eq(eba.tenantId, tenantId),
        eq(eba.batchId, cover.batchId),
        isNull(eba.endedAt),
        eq(en.status, "active"),
      ),
    )
    .orderBy(asc(en.studentId));
  return rows.map((r) => r.studentId);
}

export async function coverChannels(
  db: DbExecutor,
  tenantId: string,
): Promise<NotificationChannel[]> {
  const settings = await loadInstituteSettings(db, tenantId);
  return NOTIFICATION_CHANNELS.filter((c) => settings.switches.class_cover[c]);
}

export type CoverQueueResult = {
  queued: number;
  skipped: number;
  already: number;
};

const idSchema = z.uuid();

/**
 * The cover page's "Tell parents" button for one substitute assignment (`leave.decide` in its branch). Queues one job
 * per guardian and channel; a second press queues nothing new except for guardians skipped before. Audited.
 */
export async function sendCoverNotices(
  db: Database,
  context: AccessContext,
  assignmentId: string,
): Promise<CoverQueueResult> {
  assertCan(context, "leave.decide");
  if (!idSchema.safeParse(assignmentId).success)
    throw new CoverNoticeError("not_found");
  return db.transaction(async (tx) => {
    // Lock the assignment so a concurrent cancel of the leave waits for this to finish.
    await tx
      .select({ id: ta.id })
      .from(ta)
      .where(and(eq(ta.tenantId, context.tenantId), eq(ta.id, assignmentId)))
      .for("update");
    const cover = await liveCover(tx, context.tenantId, assignmentId);
    if (!cover || !canAccessBranch(context, cover.branchId))
      throw new CoverNoticeError("not_found");
    if (cover.endsOn < (await institutionToday(tx, context.tenantId)))
      throw new CoverNoticeError("over");
    const channels = await coverChannels(tx, context.tenantId);
    if (channels.length === 0) throw new CoverNoticeError("no_channel");
    const studentIds = await studentsOf(tx, context.tenantId, cover);
    if (studentIds.length === 0) throw new CoverNoticeError("empty");
    const result: CoverQueueResult = { queued: 0, skipped: 0, already: 0 };
    const at = new Date();
    for (const studentId of studentIds) {
      for (const channel of channels) {
        const recipients = await checkRecipients(tx, {
          tenantId: context.tenantId,
          studentId,
          event: "class_cover",
          channel,
          at,
        });
        for (const r of recipients) {
          let skipReason: string | null =
            r.decision.kind === "skip" ? r.decision.reason : null;
          if (
            !skipReason &&
            channel === "whatsapp" &&
            !toWhatsAppNumber(r.phone)
          )
            skipReason = "no_whatsapp_number";
          if (!skipReason && channel === "email" && !r.email)
            skipReason = "no_email";
          const key = coverNoticeKey(cover.id, studentId, r.guardianId);
          const enqueue = (noticeId: string) =>
            enqueueJob(tx, {
              tenantId: context.tenantId,
              event: "class_cover",
              channel,
              resourceType: "class_cover_notice",
              resourceId: noticeId,
              idempotencyKey: key,
              createdByUserId: context.userId,
            });
          const [created] = await tx
            .insert(cn)
            .values({
              tenantId: context.tenantId,
              teacherAssignmentId: cover.id,
              studentId,
              guardianId: r.guardianId,
              channel,
              idempotencyKey: key,
              status: "skipped",
              skipReason: skipReason ?? "pending",
              createdByUserId: context.userId,
            })
            .onConflictDoNothing({
              target: [cn.tenantId, cn.channel, cn.idempotencyKey],
            })
            .returning({ id: cn.id });
          const [row] = created
            ? [{ id: created.id, status: "new" as const }]
            : await tx
                .select({ id: cn.id, status: cn.status })
                .from(cn)
                .where(
                  and(
                    eq(cn.tenantId, context.tenantId),
                    eq(cn.channel, channel),
                    eq(cn.idempotencyKey, key),
                  ),
                )
                .for("update");
          if (!row) continue;
          if (row.status === "queued") {
            result.already += 1;
            continue;
          }
          if (skipReason) {
            if (row.status === "skipped")
              await tx.update(cn).set({ skipReason }).where(eq(cn.id, row.id));
            result.skipped += 1;
            continue;
          }
          const job = await enqueue(row.id);
          await tx
            .update(cn)
            .set({ status: "queued", skipReason: null, jobId: job.id })
            .where(eq(cn.id, row.id));
          result.queued += 1;
        }
      }
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "substitute.parents_told",
      resourceType: "teacher_assignment",
      resourceId: cover.id,
      newValues: { ...result, channels, students: studentIds.length },
      requestId: context.requestId ?? null,
    });
    return result;
  });
}

export type CoverNoticeState =
  "queued" | "sent" | "delivered" | "failed" | "not_sent";

export function coverNoticeState(row: {
  status: string;
  jobStatus: string | null;
  deliveryStatus: string | null;
}): CoverNoticeState {
  if (row.status === "skipped") return "not_sent";
  switch (row.deliveryStatus) {
    case "delivered":
    case "read":
      return "delivered";
    case "queued":
    case "sent":
      return "sent";
    case "failed":
      return "failed";
  }
  if (row.jobStatus === "failed" || row.jobStatus === "cancelled")
    return "failed";
  if (row.jobStatus === "succeeded") return "sent";
  return "queued";
}

export type CoverNoticeSummary = Record<CoverNoticeState, number>;

/**
 * How many class cover messages of each state each substitute assignment has (for the cover page). Counts only;
 * never names or numbers. No permission check: the cover page already needs `leave.decide`.
 */
export async function coverNoticeSummaries(
  db: DbExecutor,
  tenantId: string,
  assignmentIds: string[],
): Promise<Map<string, CoverNoticeSummary>> {
  const out = new Map<string, CoverNoticeSummary>();
  if (assignmentIds.length === 0) return out;
  const rows = await db
    .select({
      assignmentId: cn.teacherAssignmentId,
      status: cn.status,
      jobStatus: jobs.status,
      deliveryStatus: dl.status,
    })
    .from(cn)
    .leftJoin(jobs, and(eq(jobs.tenantId, cn.tenantId), eq(jobs.id, cn.jobId)))
    .leftJoin(
      dl,
      and(
        eq(dl.tenantId, cn.tenantId),
        eq(dl.jobId, cn.jobId),
        eq(dl.guardianId, cn.guardianId),
      ),
    )
    .where(
      and(
        eq(cn.tenantId, tenantId),
        inArray(cn.teacherAssignmentId, assignmentIds),
      ),
    );
  for (const row of rows) {
    const s = out.get(row.assignmentId) ?? {
      queued: 0,
      sent: 0,
      delivered: 0,
      failed: 0,
      not_sent: 0,
    };
    s[coverNoticeState(row)] += 1;
    out.set(row.assignmentId, s);
  }
  return out;
}
