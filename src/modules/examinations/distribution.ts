import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  DistributionScope,
  DistributionStatus,
  NotificationChannel,
  ResultNotificationEvent,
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
import { ExaminationNotFoundError } from "./errors";
import { parseSheetGroupKey, sheetGroupKey, type SheetGroup } from "./marks";
import { overseesExams } from "./setup";
import { idSchema } from "./validators";

/**
 * Result distribution (Phase 40, ADR-0048): a private "result available" message to each guardian of each student in
 * a published result, separate from publishing. The message never carries marks, grade or rank; the guardian signs in
 * to the parent portal to see them.
 *
 * - Who: `exams.distribute` in the examination's branch; staff who do not oversee examinations (a teacher given the
 *   permission) only for the sections and batches they teach. Resend and retry need `exams.resend`.
 * - What: the CURRENT version of each chosen group's results. A student with a missing mark or hidden from guardians
 *   is excluded, with the reason. One row and one job per guardian, channel and version
 *   (`result:<publication>:<enrollment>:<guardian>`), so repeated clicks, publishes and job runs send once.
 * - How: through `notification_jobs` and the shared delivery loop, never in the request. The resolver decides again at
 *   send time (opt-outs, consent, quiet hours). A provider failure never touches the result.
 */
const ex = schema.examinations;
const pub = schema.resultPublications;
const ps = schema.resultPublicationStudents;
const batch = schema.resultDistributionBatches;
const rn = schema.resultNotifications;
const jobs = schema.notificationJobs;
const dl = schema.notificationDeliveries;
const en = schema.studentEnrollments;
const stu = schema.students;
const g = schema.guardians;

export class DistributionRefusedError extends Error {
  constructor(
    readonly reason:
      | "no_groups"
      | "not_published"
      | "no_channel"
      | "wrong_state"
      | "nothing_to_retry"
      | "retry_limit"
      | "not_found",
  ) {
    super(
      {
        no_groups: "Choose at least one class, section or batch.",
        not_published:
          "Only published results can be sent to parents. Publish the marks first.",
        no_channel:
          "Result messages are not switched on for WhatsApp or email. Turn them on in Messages.",
        wrong_state: "This distribution cannot do that now.",
        nothing_to_retry: "There is nothing to retry.",
        retry_limit: "This message has been resent the most times allowed.",
        not_found: "That message was not found.",
      }[reason],
    );
    this.name = "DistributionRefusedError";
  }
}

/** The approved wording (variables only, no marks). The provider holds the same text as a template. */
export const RESULT_TEMPLATE_HI =
  "{student} का {exam} परिणाम अब उपलब्ध है। विस्तृत परिणाम देखने के लिए Parent Portal में लॉगिन करें। — {institute}";
export const RESULT_TEMPLATE_EN =
  "{student}'s {exam} result is now available. Sign in to the Parent Portal to see the full result. — {institute}";
export const RESULT_CORRECTED_TEMPLATE_HI =
  "{student} का {exam} का संशोधित परिणाम अब उपलब्ध है। देखने के लिए Parent Portal में लॉगिन करें। — {institute}";
export const RESULT_CORRECTED_TEMPLATE_EN =
  "A corrected {exam} result for {student} is now available. Sign in to the Parent Portal to see it. — {institute}";

export function fillResultTemplate(
  template: string,
  v: { student: string; exam: string; institute: string },
): string {
  return template
    .replace("{student}", v.student)
    .replace("{exam}", v.exam)
    .replace("{institute}", v.institute);
}

export const resultKey = (
  publicationId: string,
  enrollmentId: string,
  guardianId: string,
) => `result:${publicationId}:${enrollmentId}:${guardianId}`;

/** "98765 43210" → "•••••• 3210"; "asha@example.in" → "a•••@example.in". Never the whole destination. */
export function maskDestination(
  channel: NotificationChannel,
  value: string | null,
): string | null {
  if (!value) return null;
  if (channel === "whatsapp") {
    const digits = value.replace(/\D/g, "");
    return digits.length < 4 ? "••••" : `•••••• ${digits.slice(-4)}`;
  }
  const at = value.indexOf("@");
  if (at < 1) return "•••";
  return `${value[0]}•••${value.slice(at)}`.slice(0, 80);
}

/** Errors a retry may fix. Anything else (invalid number, no email, opted out, template missing) is not retried. */
export const TRANSIENT_ERRORS: ReadonlySet<string> = new Set([
  "network",
  "rate_limited",
  "provider_error",
  "bad_response",
  "provider_crash",
  "gave_up",
  "lease_expired",
]);
export const MAX_MANUAL_RETRIES = 3;

type ExamRow = {
  id: string;
  name: string;
  branchId: string;
  branchProgramId: string;
};

async function examFor(
  db: DbExecutor,
  context: AccessContext,
  examinationId: string,
): Promise<ExamRow> {
  const id = idSchema.safeParse(examinationId);
  if (!id.success) throw new ExaminationNotFoundError();
  const [row] = await db
    .select({
      id: ex.id,
      name: ex.name,
      branchId: ex.branchId,
      branchProgramId: ex.branchProgramId,
    })
    .from(ex)
    .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, id.data)));
  if (!row || !canAccessBranch(context, row.branchId))
    throw new ExaminationNotFoundError();
  return row;
}

/** May this person act on these groups? Oversight staff: the branch. Others: only groups they teach today. */
async function mayActOnGroups(
  db: Database,
  context: AccessContext,
  groups: SheetGroup[],
): Promise<boolean> {
  if (overseesExams(context)) return true;
  for (const group of groups)
    if (!(await canTeachGroup(db, context, group))) return false;
  return true;
}

const groupsOf = (scope: DistributionScope): SheetGroup[] => [
  ...scope.sectionIds.map((sectionId) => ({ sectionId })),
  ...scope.batchIds.map((batchId) => ({ batchId })),
];

async function channelsFor(
  db: DbExecutor,
  tenantId: string,
  event: ResultNotificationEvent,
): Promise<NotificationChannel[]> {
  const settings = await loadInstituteSettings(db, tenantId);
  return NOTIFICATION_CHANNELS.filter((c) => settings.switches[event][c]);
}

export type PreviewStudent = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  groupLabel: string;
  publicationId: string;
  version: number;
};
export type PreviewGuardian = {
  studentName: string;
  guardianName: string;
  channel: NotificationChannel;
  /** "send", "later" (quiet hours) or the reason it will not be sent. */
  decision: string;
};
export type DistributionPreview = {
  examName: string;
  channels: NotificationChannel[];
  eligible: PreviewStudent[];
  /** Students in the chosen groups whose results are not published yet (sheets not all published). */
  unpublishedGroups: { groupKey: string; label: string }[];
  excluded: { fullName: string; groupLabel: string; reason: string }[];
  guardians: PreviewGuardian[];
  counts: {
    eligibleStudents: number;
    eligibleGuardians: number;
    skippedGuardians: number;
    excludedStudents: number;
  };
  sample: string;
};

async function groupLabels(
  db: DbExecutor,
  tenantId: string,
  groups: SheetGroup[],
): Promise<Map<string, string>> {
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const out = new Map<string, string>();
  const sectionIds = groups.flatMap((x) =>
    "sectionId" in x ? [x.sectionId] : [],
  );
  const batchIds = groups.flatMap((x) => ("batchId" in x ? [x.batchId] : []));
  if (sectionIds.length)
    for (const r of await db
      .select({ id: sec.id, c: cls.name, s: sec.name })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .where(and(eq(sec.tenantId, tenantId), inArray(sec.id, sectionIds))))
      out.set(sheetGroupKey({ sectionId: r.id }), `${r.c} ${r.s}`);
  if (batchIds.length)
    for (const r of await db
      .select({ id: bat.id, c: course.name, b: bat.name })
      .from(bat)
      .innerJoin(
        course,
        and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
      )
      .where(and(eq(bat.tenantId, tenantId), inArray(bat.id, batchIds))))
      out.set(sheetGroupKey({ batchId: r.id }), `${r.c} – ${r.b}`);
  return out;
}

/** The current versions for the given groups of an examination. */
async function currentFor(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
  groups: SheetGroup[],
) {
  const sectionIds = groups.flatMap((x) =>
    "sectionId" in x ? [x.sectionId] : [],
  );
  const batchIds = groups.flatMap((x) => ("batchId" in x ? [x.batchId] : []));
  if (!sectionIds.length && !batchIds.length) return [];
  return db
    .select({
      id: pub.id,
      version: pub.version,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
    })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, tenantId),
        eq(pub.examinationId, examinationId),
        inArray(pub.status, ["published", "corrected"]),
        or(
          sectionIds.length ? inArray(pub.sectionId, sectionIds) : sql`false`,
          batchIds.length ? inArray(pub.batchId, batchIds) : sql`false`,
        ),
      ),
    );
}

type Recipient = {
  publicationId: string;
  event: ResultNotificationEvent;
  enrollmentId: string;
  studentId: string;
  studentName: string;
  guardianId: string;
  guardianName: string;
  channel: NotificationChannel;
  masked: string | null;
  /** null: send (now or after quiet hours). Otherwise why not. */
  skipReason: string | null;
  deferred: boolean;
};

/**
 * Works out who would get a message: eligible students of the current versions, excluded students with reasons, and
 * per guardian and channel what the resolver decides now. Reads only.
 */
async function computeRecipients(
  db: DbExecutor,
  tenantId: string,
  exam: ExamRow,
  groups: SheetGroup[],
  at: Date,
) {
  const labels = await groupLabels(db, tenantId, groups);
  const current = await currentFor(db, tenantId, exam.id, groups);
  const byGroup = new Map(
    current.map((p) => [
      sheetGroupKey(
        p.sectionId ? { sectionId: p.sectionId } : { batchId: p.batchId! },
      ),
      p,
    ]),
  );
  const unpublishedGroups = groups
    .map((x) => sheetGroupKey(x))
    .filter((key) => !byGroup.has(key))
    .map((key) => ({ groupKey: key, label: labels.get(key) ?? "" }));
  const eligible: PreviewStudent[] = [];
  const excluded: DistributionPreview["excluded"] = [];
  const recipients: Recipient[] = [];
  const channelsByEvent = new Map<
    ResultNotificationEvent,
    NotificationChannel[]
  >();
  for (const [key, p] of byGroup) {
    const event: ResultNotificationEvent =
      p.version > 1 ? "result_corrected" : "result";
    if (!channelsByEvent.has(event))
      channelsByEvent.set(event, await channelsFor(db, tenantId, event));
    const channels = channelsByEvent.get(event)!;
    const students = await db
      .select({
        enrollmentId: ps.enrollmentId,
        studentId: ps.studentId,
        complete: ps.complete,
        fullName: stu.fullName,
        visible: en.visibleToGuardians,
      })
      .from(ps)
      .innerJoin(
        stu,
        and(eq(stu.tenantId, ps.tenantId), eq(stu.id, ps.studentId)),
      )
      .innerJoin(
        en,
        and(eq(en.tenantId, ps.tenantId), eq(en.id, ps.enrollmentId)),
      )
      .where(and(eq(ps.tenantId, tenantId), eq(ps.publicationId, p.id)))
      .orderBy(asc(stu.fullName));
    for (const s of students) {
      const groupLabel = labels.get(key) ?? "";
      if (!s.complete) {
        excluded.push({
          fullName: s.fullName,
          groupLabel,
          reason: "missing_marks",
        });
        continue;
      }
      if (!s.visible) {
        excluded.push({
          fullName: s.fullName,
          groupLabel,
          reason: "hidden_from_guardians",
        });
        continue;
      }
      eligible.push({
        enrollmentId: s.enrollmentId,
        studentId: s.studentId,
        fullName: s.fullName,
        groupLabel,
        publicationId: p.id,
        version: p.version,
      });
      for (const channel of channels) {
        const checks = await checkRecipients(db, {
          tenantId,
          studentId: s.studentId,
          event,
          channel,
          at,
        });
        for (const r of checks) {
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
          recipients.push({
            publicationId: p.id,
            event,
            enrollmentId: s.enrollmentId,
            studentId: s.studentId,
            studentName: s.fullName,
            guardianId: r.guardianId,
            guardianName: "",
            channel,
            masked: maskDestination(
              channel,
              channel === "whatsapp" ? r.phone : r.email,
            ),
            skipReason,
            deferred: r.decision.kind === "defer",
          });
        }
      }
    }
  }
  if (recipients.length) {
    const names = await db
      .select({ id: g.id, fullName: g.fullName })
      .from(g)
      .where(
        and(
          eq(g.tenantId, tenantId),
          inArray(g.id, [...new Set(recipients.map((r) => r.guardianId))]),
        ),
      );
    const byId = new Map(names.map((n) => [n.id, n.fullName]));
    for (const r of recipients) r.guardianName = byId.get(r.guardianId) ?? "";
  }
  const channels = [...new Set([...channelsByEvent.values()].flat())];
  return { eligible, excluded, unpublishedGroups, recipients, channels };
}

const scopeSchema = z.object({
  groupKeys: z.array(z.string().max(80)).min(1).max(100),
});

function toScope(groupKeys: string[]): {
  groups: SheetGroup[];
  scope: Omit<DistributionScope, "publicationIds">;
} {
  const groups: SheetGroup[] = [];
  for (const key of new Set(groupKeys)) {
    const group = parseSheetGroupKey(key);
    if (!group) throw new DistributionRefusedError("no_groups");
    groups.push(group);
  }
  if (groups.length === 0) throw new DistributionRefusedError("no_groups");
  return {
    groups,
    scope: {
      sectionIds: groups.flatMap((x) =>
        "sectionId" in x ? [x.sectionId] : [],
      ),
      batchIds: groups.flatMap((x) => ("batchId" in x ? [x.batchId] : [])),
    },
  };
}

async function instituteName(db: DbExecutor, tenantId: string) {
  const [t] = await db
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId));
  return t?.name ?? "";
}

function previewFrom(
  exam: ExamRow,
  institute: string,
  computed: Awaited<ReturnType<typeof computeRecipients>>,
): DistributionPreview {
  const guardians = computed.recipients.map((r) => ({
    studentName: r.studentName,
    guardianName: r.guardianName,
    channel: r.channel,
    decision: r.skipReason ?? (r.deferred ? "later" : "send"),
  }));
  const sending = computed.recipients.filter((r) => !r.skipReason);
  return {
    examName: exam.name,
    channels: computed.channels,
    eligible: computed.eligible,
    unpublishedGroups: computed.unpublishedGroups,
    excluded: computed.excluded,
    guardians,
    counts: {
      eligibleStudents: computed.eligible.length,
      eligibleGuardians: new Set(sending.map((r) => r.guardianId)).size,
      skippedGuardians: computed.recipients.length - sending.length,
      excludedStudents: computed.excluded.length,
    },
    sample: fillResultTemplate(RESULT_TEMPLATE_HI, {
      student: computed.eligible[0]?.fullName ?? "{student}",
      exam: exam.name,
      institute,
    }),
  };
}

/**
 * Step 1 of a bulk send: works out the preview for the chosen groups and records a distribution in `preview_ready`.
 * Nothing is queued. Refused when none of the groups has published results.
 */
export async function previewDistribution(
  db: Database,
  context: AccessContext,
  input: { examinationId: string; groupKeys: string[] },
): Promise<{ batchId: string; preview: DistributionPreview }> {
  assertCan(context, "exams.distribute");
  const exam = await examFor(db, context, input.examinationId);
  const { groupKeys } = scopeSchema.parse({ groupKeys: input.groupKeys });
  const { groups, scope } = toScope(groupKeys);
  if (!(await mayActOnGroups(db, context, groups)))
    throw new ExaminationNotFoundError();
  const computed = await computeRecipients(
    db,
    context.tenantId,
    exam,
    groups,
    new Date(),
  );
  const publicationIds = [
    ...new Set(computed.eligible.map((s) => s.publicationId)),
  ];
  if (computed.unpublishedGroups.length === groups.length)
    throw new DistributionRefusedError("not_published");
  const preview = previewFrom(
    exam,
    await instituteName(db, context.tenantId),
    computed,
  );
  const [row] = await db
    .insert(batch)
    .values({
      tenantId: context.tenantId,
      examinationId: exam.id,
      branchProgramId: exam.branchProgramId,
      branchId: exam.branchId,
      mode: "manual_bulk",
      scope: { ...scope, publicationIds },
      status: "preview_ready",
      eligibleStudents: preview.counts.eligibleStudents,
      eligibleGuardians: preview.counts.eligibleGuardians,
      excludedStudents: preview.counts.excludedStudents,
      skippedCount: preview.counts.skippedGuardians,
      initiatedByUserId: context.userId,
    })
    .returning({ id: batch.id });
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "results.distribution_previewed",
    resourceType: "result_distribution",
    resourceId: row!.id,
    newValues: { examinationId: exam.id, ...scope, ...preview.counts },
    requestId: context.requestId ?? null,
  });
  return { batchId: row!.id, preview };
}

type BatchRow = typeof batch.$inferSelect;

async function batchFor(
  db: DbExecutor,
  context: AccessContext,
  batchId: string,
  lock = false,
): Promise<BatchRow> {
  const id = idSchema.safeParse(batchId);
  if (!id.success) throw new ExaminationNotFoundError();
  const query = db
    .select()
    .from(batch)
    .where(and(eq(batch.tenantId, context.tenantId), eq(batch.id, id.data)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row || !canAccessBranch(context, row.branchId))
    throw new ExaminationNotFoundError();
  return row;
}

/** The preview of a recorded distribution, worked out again now (for the confirmation screen). */
export async function getDistributionPreview(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<{ batch: BatchRow; preview: DistributionPreview } | null> {
  if (!can(context, "exams.distribute")) return null;
  let row: BatchRow;
  try {
    row = await batchFor(db, context, batchId);
  } catch {
    return null;
  }
  const groups = groupsOf(row.scope);
  if (!(await mayActOnGroups(db, context, groups))) return null;
  const exam = await examFor(db, context, row.examinationId);
  const computed = await computeRecipients(
    db,
    context.tenantId,
    exam,
    groups,
    new Date(),
  );
  return {
    batch: row,
    preview: previewFrom(
      exam,
      await instituteName(db, context.tenantId),
      computed,
    ),
  };
}

export type QueueCounts = { queued: number; skipped: number; already: number };

/** Inserts the rows and jobs for a distribution's recipients, inside the caller's transaction. No permission check. */
async function queueRecipients(
  tx: DbExecutor,
  input: {
    tenantId: string;
    userId: string;
    batchId: string;
    recipients: Recipient[];
  },
): Promise<QueueCounts> {
  const counts: QueueCounts = { queued: 0, skipped: 0, already: 0 };
  const templates = new Map<string, string>();
  for (const r of input.recipients) {
    const key = resultKey(r.publicationId, r.enrollmentId, r.guardianId);
    const tKey = `${r.event}.${r.channel}`;
    if (!templates.has(tKey)) {
      const mt = schema.messageTemplates;
      const [t] =
        r.channel === "whatsapp"
          ? await tx
              .select({ name: mt.providerTemplate })
              .from(mt)
              .where(
                and(
                  eq(mt.tenantId, input.tenantId),
                  eq(mt.event, r.event),
                  eq(mt.channel, "whatsapp"),
                  eq(mt.active, true),
                ),
              )
              .orderBy(mt.language)
              .limit(1)
          : [];
      templates.set(
        tKey,
        t?.name ??
          (r.event === "result" ? "result_available" : "result_corrected"),
      );
    }
    const [created] = await tx
      .insert(rn)
      .values({
        tenantId: input.tenantId,
        batchId: input.batchId,
        publicationId: r.publicationId,
        enrollmentId: r.enrollmentId,
        studentId: r.studentId,
        guardianId: r.guardianId,
        event: r.event,
        channel: r.channel,
        maskedDestination: r.masked,
        template: templates.get(tKey)!.slice(0, 80),
        idempotencyKey: key,
        status: "skipped",
        skipReason: r.skipReason ?? "pending",
        createdByUserId: input.userId,
      })
      .onConflictDoNothing({
        target: [rn.tenantId, rn.channel, rn.idempotencyKey],
      })
      .returning({ id: rn.id });
    if (!created) {
      // Already sent (or skipped) for this guardian and version, by this or an earlier distribution.
      counts.already += 1;
      continue;
    }
    if (r.skipReason) {
      counts.skipped += 1;
      continue;
    }
    const job = await enqueueJob(tx, {
      tenantId: input.tenantId,
      event: r.event,
      channel: r.channel,
      resourceType: "result_notification",
      resourceId: created.id,
      idempotencyKey: key,
      createdByUserId: input.userId,
    });
    await tx
      .update(rn)
      .set({ status: "queued", skipReason: null, jobId: job.id })
      .where(eq(rn.id, created.id));
    counts.queued += 1;
  }
  return counts;
}

/**
 * Step 2: queues the messages of a previewed distribution (or resumes a cancelled one). Works out the recipients again
 * at this moment, from the CURRENT versions of its groups.
 */
export async function sendDistribution(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<QueueCounts> {
  assertCan(context, "exams.distribute");
  return db.transaction(async (tx) => {
    const row = await batchFor(tx, context, batchId, true);
    const resume = row.status === "cancelled";
    if (row.status !== "preview_ready" && !resume)
      throw new DistributionRefusedError("wrong_state");
    const groups = groupsOf(row.scope);
    if (!(await mayActOnGroups(db, context, groups)))
      throw new ExaminationNotFoundError();
    const exam = await examFor(tx, context, row.examinationId);
    const computed = await computeRecipients(
      tx,
      context.tenantId,
      exam,
      groups,
      new Date(),
    );
    if (computed.eligible.length === 0 && computed.unpublishedGroups.length)
      throw new DistributionRefusedError("not_published");
    if (computed.channels.length === 0)
      throw new DistributionRefusedError("no_channel");
    let counts: QueueCounts;
    if (resume) {
      counts = await requeueRows(tx, context, row.id, ["cancelled"]);
    } else {
      counts = await queueRecipients(tx, {
        tenantId: context.tenantId,
        userId: context.userId,
        batchId: row.id,
        recipients: computed.recipients,
      });
    }
    await tx
      .update(batch)
      .set({
        status: "queued",
        queuedAt: sql`coalesce(${batch.queuedAt}, now())`,
        queuedCount: sql`${batch.queuedCount} + ${counts.queued}`,
        skippedCount: resume ? batch.skippedCount : counts.skipped,
        cancelledAt: null,
        cancelledByUserId: null,
      })
      .where(and(eq(batch.tenantId, context.tenantId), eq(batch.id, row.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: resume
        ? "results.distribution_resumed"
        : "results.distribution_queued",
      resourceType: "result_distribution",
      resourceId: row.id,
      newValues: { ...counts, channels: computed.channels },
      requestId: context.requestId ?? null,
    });
    await refreshBatchStatus(tx, context.tenantId, row.id);
    return counts;
  });
}

/**
 * The automatic distribution of one publication, created after its publish transaction committed (or by the job
 * runner's sweep). Runs once: the publication's flag moves from `pending` to `queued` in the same transaction. The
 * member who published is recorded as the initiator.
 */
export async function runAutomaticDistribution(
  db: Database,
  publicationId: string,
): Promise<QueueCounts | null> {
  return db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(pub)
      .where(
        and(eq(pub.id, publicationId), eq(pub.autoDistribution, "pending")),
      )
      .for("update", { skipLocked: true });
    if (!p) return null;
    const group: SheetGroup = p.sectionId
      ? { sectionId: p.sectionId }
      : { batchId: p.batchId! };
    const [exam] = await tx
      .select({
        id: ex.id,
        name: ex.name,
        branchId: ex.branchId,
        branchProgramId: ex.branchProgramId,
      })
      .from(ex)
      .where(and(eq(ex.tenantId, p.tenantId), eq(ex.id, p.examinationId)));
    const current = p.status === "published" || p.status === "corrected";
    const computed = current
      ? await computeRecipients(tx, p.tenantId, exam!, [group], new Date())
      : null;
    const recipients = (computed?.recipients ?? []).filter(
      (r) => r.publicationId === p.id,
    );
    const [b] = await tx
      .insert(batch)
      .values({
        tenantId: p.tenantId,
        examinationId: p.examinationId,
        branchProgramId: p.branchProgramId,
        branchId: p.branchId,
        mode: "automatic_on_publish",
        scope: {
          sectionIds: p.sectionId ? [p.sectionId] : [],
          batchIds: p.batchId ? [p.batchId] : [],
          publicationIds: [p.id],
        },
        status: "queued",
        eligibleStudents: computed?.eligible.length ?? 0,
        eligibleGuardians: new Set(
          recipients.filter((r) => !r.skipReason).map((r) => r.guardianId),
        ).size,
        excludedStudents: computed?.excluded.length ?? 0,
        initiatedByUserId: p.publishedByUserId,
        queuedAt: new Date(),
      })
      .returning({ id: batch.id });
    const counts = await queueRecipients(tx, {
      tenantId: p.tenantId,
      userId: p.publishedByUserId,
      batchId: b!.id,
      recipients,
    });
    await tx
      .update(batch)
      .set({ queuedCount: counts.queued, skippedCount: counts.skipped })
      .where(eq(batch.id, b!.id));
    await tx
      .update(pub)
      .set({ autoDistribution: "queued" })
      .where(eq(pub.id, p.id));
    await writeAuditLog(tx, {
      tenantId: p.tenantId,
      actorUserId: p.publishedByUserId,
      source: "app",
      action: "results.distribution_queued",
      resourceType: "result_distribution",
      resourceId: b!.id,
      newValues: { ...counts, automatic: true, publicationId: p.id },
    });
    await refreshBatchStatus(tx, p.tenantId, b!.id);
    return counts;
  });
}

/** For the job runner: automatic distributions still `pending` (the request ended before creating them). */
export async function sweepPendingAutoDistributions(
  db: Database,
  limit = 20,
): Promise<number> {
  const rows = await db
    .select({ id: pub.id })
    .from(pub)
    .where(
      and(
        eq(pub.autoDistribution, "pending"),
        lt(pub.publishedAt, sql`now() - interval '1 minute'`),
      ),
    )
    .orderBy(asc(pub.publishedAt))
    .limit(limit);
  let done = 0;
  for (const r of rows) {
    try {
      if (await runAutomaticDistribution(db, r.id)) done += 1;
    } catch (error) {
      console.error("[results] automatic distribution sweep failed", {
        kind: error instanceof Error ? error.name : typeof error,
      });
    }
  }
  return done;
}

/** Cancels the jobs of a publication's messages that have not run yet (a withdrawal). Inside the caller's transaction. */
export async function cancelUnsentForPublication(
  tx: DbExecutor,
  tenantId: string,
  publicationId: string,
): Promise<number> {
  const rows = await tx
    .select({ id: rn.id, jobId: rn.jobId })
    .from(rn)
    .innerJoin(jobs, and(eq(jobs.tenantId, rn.tenantId), eq(jobs.id, rn.jobId)))
    .where(
      and(
        eq(rn.tenantId, tenantId),
        eq(rn.publicationId, publicationId),
        eq(rn.status, "queued"),
        eq(jobs.status, "queued"),
      ),
    );
  return cancelRows(tx, tenantId, rows);
}

async function cancelRows(
  tx: DbExecutor,
  tenantId: string,
  rows: { id: string; jobId: string | null }[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const jobIds = rows.flatMap((r) => (r.jobId ? [r.jobId] : []));
  const cancelled = jobIds.length
    ? await tx
        .update(jobs)
        .set({
          status: "cancelled",
          finishedAt: sql`now()`,
          lastErrorCode: "cancelled",
        })
        .where(
          and(
            eq(jobs.tenantId, tenantId),
            inArray(jobs.id, jobIds),
            eq(jobs.status, "queued"),
          ),
        )
        .returning({ id: jobs.id })
    : [];
  const done = new Set(cancelled.map((c) => c.id));
  const ids = rows.filter((r) => r.jobId && done.has(r.jobId)).map((r) => r.id);
  if (ids.length)
    await tx
      .update(rn)
      .set({ status: "cancelled" })
      .where(and(eq(rn.tenantId, tenantId), inArray(rn.id, ids)));
  return ids.length;
}

/** Pauses a distribution: cancels the messages not sent yet. "Send" on it again resumes them. */
export async function cancelDistribution(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<{ cancelled: number }> {
  assertCan(context, "exams.distribute");
  return db.transaction(async (tx) => {
    const row = await batchFor(tx, context, batchId, true);
    if (!(await mayActOnGroups(db, context, groupsOf(row.scope))))
      throw new ExaminationNotFoundError();
    if (row.status === "cancelled" || row.status === "not_started")
      throw new DistributionRefusedError("wrong_state");
    const pending =
      row.status === "preview_ready"
        ? []
        : await tx
            .select({ id: rn.id, jobId: rn.jobId })
            .from(rn)
            .innerJoin(
              jobs,
              and(eq(jobs.tenantId, rn.tenantId), eq(jobs.id, rn.jobId)),
            )
            .where(
              and(
                eq(rn.tenantId, context.tenantId),
                eq(rn.batchId, row.id),
                eq(rn.status, "queued"),
                eq(jobs.status, "queued"),
              ),
            );
    const cancelled = await cancelRows(tx, context.tenantId, pending);
    await tx
      .update(batch)
      .set({
        status: "cancelled",
        cancelledAt: sql`now()`,
        cancelledByUserId: context.userId,
      })
      .where(and(eq(batch.tenantId, context.tenantId), eq(batch.id, row.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.distribution_cancelled",
      resourceType: "result_distribution",
      resourceId: row.id,
      newValues: { cancelled },
      requestId: context.requestId ?? null,
    });
    return { cancelled };
  });
}

/** Gives rows a fresh job. `fromStatuses`: which row statuses qualify. Counts against the manual retry limit. */
async function requeueRows(
  tx: DbExecutor,
  context: AccessContext,
  batchId: string,
  fromStatuses: ("cancelled" | "failed")[],
): Promise<QueueCounts> {
  const rows = await rowsWithState(tx, context.tenantId, { batchId });
  const counts: QueueCounts = { queued: 0, skipped: 0, already: 0 };
  for (const r of rows) {
    const qualifies =
      (fromStatuses.includes("cancelled") && r.status === "cancelled") ||
      (fromStatuses.includes("failed") &&
        r.state === "failed" &&
        TRANSIENT_ERRORS.has(r.error ?? ""));
    if (!qualifies) continue;
    if (r.manualRetries >= MAX_MANUAL_RETRIES) {
      counts.skipped += 1;
      continue;
    }
    await requeueOne(tx, context, r);
    counts.queued += 1;
  }
  return counts;
}

async function requeueOne(
  tx: DbExecutor,
  context: AccessContext,
  r: { id: string; event: string; channel: string; manualRetries: number },
) {
  const job = await enqueueJob(tx, {
    tenantId: context.tenantId,
    event: r.event as ResultNotificationEvent,
    channel: r.channel as NotificationChannel,
    resourceType: "result_notification",
    resourceId: r.id,
    idempotencyKey: `resend:${randomUUID()}`,
    createdByUserId: context.userId,
  });
  await tx
    .update(rn)
    .set({
      status: "queued",
      skipReason: null,
      jobId: job.id,
      manualRetries: r.manualRetries + 1,
    })
    .where(and(eq(rn.tenantId, context.tenantId), eq(rn.id, r.id)));
}

/** Retries the failed messages of a distribution whose error a retry may fix (not invalid numbers or opt-outs). */
export async function retryFailedDistribution(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<QueueCounts> {
  assertCan(context, "exams.resend");
  return db.transaction(async (tx) => {
    const row = await batchFor(tx, context, batchId, true);
    if (!(await mayActOnGroups(db, context, groupsOf(row.scope))))
      throw new ExaminationNotFoundError();
    const counts = await requeueRows(tx, context, row.id, ["failed"]);
    if (counts.queued === 0)
      throw new DistributionRefusedError("nothing_to_retry");
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.distribution_retried",
      resourceType: "result_distribution",
      resourceId: row.id,
      newValues: counts,
      requestId: context.requestId ?? null,
    });
    await refreshBatchStatus(tx, context.tenantId, row.id);
    return counts;
  });
}

/**
 * Resends one guardian's message (from a student's delivery record): a new job for the same row. Never republishes or
 * changes the result; refused for a version that is no longer current.
 */
export async function resendResultNotification(
  db: Database,
  context: AccessContext,
  notificationId: string,
): Promise<void> {
  assertCan(context, "exams.resend");
  const id = idSchema.safeParse(notificationId);
  if (!id.success) throw new DistributionRefusedError("not_found");
  await db.transaction(async (tx) => {
    const [r] = await tx
      .select({
        id: rn.id,
        event: rn.event,
        channel: rn.channel,
        manualRetries: rn.manualRetries,
        status: rn.status,
        skipReason: rn.skipReason,
        batchId: rn.batchId,
        branchId: batch.branchId,
        scope: batch.scope,
        publicationStatus: pub.status,
      })
      .from(rn)
      .innerJoin(
        batch,
        and(eq(batch.tenantId, rn.tenantId), eq(batch.id, rn.batchId)),
      )
      .innerJoin(
        pub,
        and(eq(pub.tenantId, rn.tenantId), eq(pub.id, rn.publicationId)),
      )
      .where(and(eq(rn.tenantId, context.tenantId), eq(rn.id, id.data)))
      .for("update", { of: rn });
    if (!r || !canAccessBranch(context, r.branchId))
      throw new DistributionRefusedError("not_found");
    if (!(await mayActOnGroups(db, context, groupsOf(r.scope))))
      throw new DistributionRefusedError("not_found");
    if (
      r.publicationStatus !== "published" &&
      r.publicationStatus !== "corrected"
    )
      throw new DistributionRefusedError("wrong_state");
    if (r.status === "skipped")
      throw new DistributionRefusedError("wrong_state");
    if (r.manualRetries >= MAX_MANUAL_RETRIES)
      throw new DistributionRefusedError("retry_limit");
    await requeueOne(tx, context, r);
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.notification_resent",
      resourceType: "result_notification",
      resourceId: r.id,
      newValues: { batchId: r.batchId, channel: r.channel },
      requestId: context.requestId ?? null,
    });
    await refreshBatchStatus(tx, context.tenantId, r.batchId);
  });
}

export type ResultDeliveryState =
  | "pending"
  | "queued"
  | "processing"
  | "sent_to_provider"
  | "delivered"
  | "read"
  | "failed"
  | "retry_scheduled"
  | "cancelled"
  | "skipped";

/** One row's state from its own status, its job and the job's delivery. "Delivered" and "read" only from the provider. */
export function resultDeliveryState(row: {
  status: string;
  skipReason: string | null;
  jobStatus: string | null;
  jobError: string | null;
  deliveryStatus: string | null;
  deliveryError: string | null;
}): { state: ResultDeliveryState; error: string | null } {
  if (row.status === "skipped")
    return { state: "skipped", error: row.skipReason };
  if (row.status === "cancelled") return { state: "cancelled", error: null };
  switch (row.deliveryStatus) {
    case "read":
      return { state: "read", error: null };
    case "delivered":
      return { state: "delivered", error: null };
    case "queued":
    case "sent":
      return { state: "sent_to_provider", error: null };
    case "failed":
      return { state: "failed", error: row.deliveryError };
    case "retry_scheduled":
      return { state: "retry_scheduled", error: row.deliveryError };
    case "pending":
      return { state: "processing", error: null };
  }
  switch (row.jobStatus) {
    case "running":
      return { state: "processing", error: null };
    case "failed":
      return { state: "failed", error: row.jobError };
    case "cancelled":
      return { state: "cancelled", error: row.jobError };
    case "succeeded":
      // The job finished without a delivery to this guardian (e.g. opted out since): not sent.
      return { state: "failed", error: row.jobError ?? "no_recipient" };
  }
  return { state: "queued", error: null };
}

async function rowsWithState(
  db: DbExecutor,
  tenantId: string,
  where: { batchId?: string; publicationIds?: string[]; enrollmentId?: string },
) {
  const rows = await db
    .select({
      id: rn.id,
      batchId: rn.batchId,
      publicationId: rn.publicationId,
      enrollmentId: rn.enrollmentId,
      guardianId: rn.guardianId,
      studentName: stu.fullName,
      guardianName: g.fullName,
      event: rn.event,
      channel: rn.channel,
      maskedDestination: rn.maskedDestination,
      template: rn.template,
      status: rn.status,
      skipReason: rn.skipReason,
      manualRetries: rn.manualRetries,
      jobStatus: jobs.status,
      jobError: jobs.lastErrorCode,
      jobAttempts: jobs.attempts,
      deliveryStatus: dl.status,
      deliveryError: dl.errorCode,
      providerMessageId: dl.providerMessageId,
      createdAt: rn.createdAt,
    })
    .from(rn)
    .innerJoin(
      stu,
      and(eq(stu.tenantId, rn.tenantId), eq(stu.id, rn.studentId)),
    )
    .innerJoin(g, and(eq(g.tenantId, rn.tenantId), eq(g.id, rn.guardianId)))
    .leftJoin(jobs, and(eq(jobs.tenantId, rn.tenantId), eq(jobs.id, rn.jobId)))
    .leftJoin(
      dl,
      and(
        eq(dl.tenantId, rn.tenantId),
        eq(dl.jobId, rn.jobId),
        eq(dl.guardianId, rn.guardianId),
      ),
    )
    .where(
      and(
        eq(rn.tenantId, tenantId),
        where.batchId ? eq(rn.batchId, where.batchId) : undefined,
        where.publicationIds
          ? where.publicationIds.length
            ? inArray(rn.publicationId, where.publicationIds)
            : sql`false`
          : undefined,
        where.enrollmentId
          ? eq(rn.enrollmentId, where.enrollmentId)
          : undefined,
      ),
    )
    .orderBy(asc(stu.fullName), asc(g.fullName), asc(rn.channel))
    .limit(5000);
  return rows.map((r) => {
    const s = resultDeliveryState(r);
    return { ...r, state: s.state, error: s.error };
  });
}

export type DeliveryLine = Awaited<ReturnType<typeof rowsWithState>>[number];

/** Works out a queued distribution's status from its rows and stores it. */
export async function refreshBatchStatus(
  db: DbExecutor,
  tenantId: string,
  batchId: string,
): Promise<DistributionStatus | null> {
  const [row] = await db
    .select({ status: batch.status })
    .from(batch)
    .where(and(eq(batch.tenantId, tenantId), eq(batch.id, batchId)));
  if (
    !row ||
    !["queued", "partially_sent", "completed", "failed"].includes(row.status)
  )
    return (row?.status as DistributionStatus) ?? null;
  const rows = await rowsWithState(db, tenantId, { batchId });
  const sent = rows.filter(
    (r) => r.status === "queued" || r.status === "cancelled",
  );
  const open = sent.filter((r) =>
    ["queued", "processing", "retry_scheduled"].includes(r.state),
  ).length;
  const failed = sent.filter((r) => r.state === "failed").length;
  const ok = sent.filter((r) =>
    ["sent_to_provider", "delivered", "read"].includes(r.state),
  ).length;
  const status: DistributionStatus =
    open > 0
      ? ok + failed > 0
        ? "partially_sent"
        : "queued"
      : failed > 0
        ? ok > 0
          ? "partially_sent"
          : "failed"
        : "completed";
  if (status !== row.status)
    await db
      .update(batch)
      .set({ status })
      .where(and(eq(batch.tenantId, tenantId), eq(batch.id, batchId)));
  return status;
}

export type DistributionCounts = Record<ResultDeliveryState, number>;
const emptyCounts = (): DistributionCounts => ({
  pending: 0,
  queued: 0,
  processing: 0,
  sent_to_provider: 0,
  delivered: 0,
  read: 0,
  failed: 0,
  retry_scheduled: 0,
  cancelled: 0,
  skipped: 0,
});

export type DistributionPanel = {
  canDistribute: boolean;
  canResend: boolean;
  channels: NotificationChannel[];
  /** Eligible guardians across the current versions (preview figure). */
  eligibleGuardians: number;
  counts: DistributionCounts;
  skipReasons: Record<string, number>;
  batches: {
    id: string;
    mode: string;
    status: DistributionStatus;
    initiatedBy: string;
    createdAt: Date;
    queuedCount: number;
    skippedCount: number;
  }[];
};

/**
 * The distribution panel of an examination page: totals over the CURRENT versions' messages, the reasons for skips,
 * and every distribution with who started it. Null when the person may not see the examination's distributions.
 */
export async function getDistributionPanel(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<DistributionPanel | null> {
  if (!can(context, "exams.read")) return null;
  if (!overseesExams(context) && !can(context, "exams.distribute")) return null;
  let exam: ExamRow;
  try {
    exam = await examFor(db, context, examinationId);
  } catch {
    return null;
  }
  const current = await db
    .select({ id: pub.id })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, context.tenantId),
        eq(pub.examinationId, exam.id),
        inArray(pub.status, ["published", "corrected"]),
      ),
    );
  const rows = await rowsWithState(db, context.tenantId, {
    publicationIds: current.map((c) => c.id),
  });
  const counts = emptyCounts();
  const skipReasons: Record<string, number> = {};
  for (const r of rows) {
    counts[r.state] += 1;
    if (r.state === "skipped" && r.error)
      skipReasons[r.error] = (skipReasons[r.error] ?? 0) + 1;
  }
  const initiator = schema.users;
  const batches = await db
    .select({
      id: batch.id,
      mode: batch.mode,
      status: batch.status,
      initiatedBy: initiator.name,
      createdAt: batch.createdAt,
      queuedCount: batch.queuedCount,
      skippedCount: batch.skippedCount,
      eligibleGuardians: batch.eligibleGuardians,
    })
    .from(batch)
    .innerJoin(initiator, eq(initiator.id, batch.initiatedByUserId))
    .where(
      and(
        eq(batch.tenantId, context.tenantId),
        eq(batch.examinationId, exam.id),
      ),
    )
    .orderBy(desc(batch.createdAt))
    .limit(50);
  const channels = [
    ...new Set([
      ...(await channelsFor(db, context.tenantId, "result")),
      ...(await channelsFor(db, context.tenantId, "result_corrected")),
    ]),
  ];
  return {
    canDistribute: can(context, "exams.distribute"),
    canResend: can(context, "exams.resend"),
    channels,
    eligibleGuardians: new Set(
      rows.filter((r) => r.status !== "skipped").map((r) => r.guardianId),
    ).size,
    counts,
    skipReasons,
    batches: batches.map((b) => ({
      ...b,
      status: b.status as DistributionStatus,
    })),
  };
}

/** The delivery report of one distribution: every recipient row with its state. Null when not allowed. */
export async function getDistributionReport(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<{
  batch: BatchRow & { examName: string; initiatedBy: string };
  lines: DeliveryLine[];
} | null> {
  if (!can(context, "exams.distribute") && !can(context, "exams.resend"))
    return null;
  let row: BatchRow;
  try {
    row = await batchFor(db, context, batchId);
  } catch {
    return null;
  }
  if (!(await mayActOnGroups(db, context, groupsOf(row.scope)))) return null;
  await refreshBatchStatus(db, context.tenantId, row.id);
  const [meta] = await db
    .select({ examName: ex.name, initiatedBy: schema.users.name })
    .from(batch)
    .innerJoin(
      ex,
      and(eq(ex.tenantId, batch.tenantId), eq(ex.id, batch.examinationId)),
    )
    .innerJoin(schema.users, eq(schema.users.id, batch.initiatedByUserId))
    .where(eq(batch.id, row.id));
  const [fresh] = await db.select().from(batch).where(eq(batch.id, row.id));
  return {
    batch: {
      ...fresh!,
      examName: meta!.examName,
      initiatedBy: meta!.initiatedBy,
    },
    lines: await rowsWithState(db, context.tenantId, { batchId: row.id }),
  };
}

/** A student's result messages across all distributions (for their delivery record). */
export async function listStudentResultMessages(
  db: Database,
  context: AccessContext,
  examinationId: string,
  enrollmentId: string,
): Promise<DeliveryLine[] | null> {
  if (!can(context, "exams.distribute") && !can(context, "exams.resend"))
    return null;
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) return null;
  let exam: ExamRow;
  try {
    exam = await examFor(db, context, examinationId);
  } catch {
    return null;
  }
  const pubs = await db
    .select({ id: pub.id })
    .from(pub)
    .where(
      and(eq(pub.tenantId, context.tenantId), eq(pub.examinationId, exam.id)),
    );
  return rowsWithState(db, context.tenantId, {
    publicationIds: pubs.map((p) => p.id),
    enrollmentId: id.data,
  });
}

/** Rows of a distribution for tests. No permission check. */
export async function listDistributionRows(
  db: DbExecutor,
  tenantId: string,
  batchId: string,
) {
  return db
    .select()
    .from(rn)
    .where(and(eq(rn.tenantId, tenantId), eq(rn.batchId, batchId)))
    .orderBy(asc(rn.createdAt));
}

export type DistributableExam = {
  examinationId: string;
  examName: string;
  branchId: string;
  branchName: string;
  programId: string;
  programName: string;
  groups: { groupKey: string; label: string; version: number }[];
};

/**
 * Examinations with released results that this person may send, for the "send results" page: filtered by branch,
 * program and class/section or course/batch. `exams.distribute` in the person's branches; teachers only their groups.
 */
export async function listDistributableExams(
  db: Database,
  context: AccessContext,
  filter: { branchId?: string; programId?: string; groupKey?: string } = {},
): Promise<DistributableExam[]> {
  if (!can(context, "exams.distribute")) return [];
  const br = schema.branches;
  const bp = schema.branchPrograms;
  const pr = schema.programs;
  const scope = context.branchScope;
  const branchId = idSchema.safeParse(filter.branchId ?? "");
  const programId = idSchema.safeParse(filter.programId ?? "");
  const group = filter.groupKey ? parseSheetGroupKey(filter.groupKey) : null;
  const rows = await db
    .select({
      examinationId: ex.id,
      examName: ex.name,
      branchId: ex.branchId,
      branchName: br.name,
      programId: pr.id,
      programName: pr.name,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
      version: pub.version,
      createdAt: ex.createdAt,
    })
    .from(pub)
    .innerJoin(
      ex,
      and(eq(ex.tenantId, pub.tenantId), eq(ex.id, pub.examinationId)),
    )
    .innerJoin(br, and(eq(br.tenantId, ex.tenantId), eq(br.id, ex.branchId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, ex.tenantId), eq(bp.id, ex.branchProgramId)),
    )
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .where(
      and(
        eq(pub.tenantId, context.tenantId),
        inArray(pub.status, ["published", "corrected"]),
        scope.kind === "all"
          ? undefined
          : scope.branchIds.size === 0
            ? sql`false`
            : inArray(ex.branchId, [...scope.branchIds]),
        branchId.success ? eq(ex.branchId, branchId.data) : undefined,
        programId.success ? eq(pr.id, programId.data) : undefined,
        group
          ? "sectionId" in group
            ? eq(pub.sectionId, group.sectionId)
            : eq(pub.batchId, group.batchId)
          : undefined,
      ),
    )
    .orderBy(desc(ex.createdAt))
    .limit(500);
  const labels = await groupLabels(
    db,
    context.tenantId,
    rows.map((r) =>
      r.sectionId ? { sectionId: r.sectionId } : { batchId: r.batchId! },
    ),
  );
  const out = new Map<string, DistributableExam>();
  for (const r of rows) {
    const g: SheetGroup = r.sectionId
      ? { sectionId: r.sectionId }
      : { batchId: r.batchId! };
    if (!overseesExams(context) && !(await canTeachGroup(db, context, g)))
      continue;
    const e = out.get(r.examinationId) ?? {
      examinationId: r.examinationId,
      examName: r.examName,
      branchId: r.branchId,
      branchName: r.branchName,
      programId: r.programId,
      programName: r.programName,
      groups: [],
    };
    const key = sheetGroupKey(g);
    e.groups.push({
      groupKey: key,
      label: labels.get(key) ?? "",
      version: r.version,
    });
    out.set(r.examinationId, e);
  }
  return [...out.values()];
}
