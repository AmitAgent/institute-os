import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import { enqueueJob } from "@/jobs/runner";
import { schema, type Database } from "@/lib/db";
import {
  CLASS_TEST_CATEGORIES,
  type ExaminationCategory,
  type NotificationChannel,
  type ResultNotificationEvent,
} from "@/lib/db/schema";
import { NOTIFICATION_CHANNELS } from "@/lib/db/schema/notifications";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CLASS_TEST_SHARE_JOB } from "@/modules/notifications/class-test-share-job";
import {
  checkRecipients,
  type RecipientCheck,
} from "@/modules/notifications/consent";
import { loadInstituteSettings } from "@/modules/notifications/settings";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { canMessageParents } from "@/modules/service-accounts";
import { canTeachGroup } from "@/modules/staff";
import { maskDestination } from "./distribution";
import { MarkSheetUnavailableError } from "./errors";
import { evaluate, type PaperRules } from "./grading";
import {
  findSheet,
  loadPaper,
  paperRules,
  sheetGroupOf,
  type SheetRowData,
} from "./marks";
import { idSchema } from "./validators";

/**
 * Sharing class-test marks with parents before approval (ADR-0089).
 *
 * A share is a separate record of one student's mark in one subject. It never moves the mark sheet: approval,
 * publication, report cards, analysis and early warnings work exactly as before and never read it.
 *
 * - Who: `exams.enter` and the SUBJECT teacher of the paper in the sheet's section or batch today, while the owner's
 *   switch is on. Withdrawing and allowing again: `exams.publish` in the branch.
 * - What: a submitted sheet of a class test (`CLASS_TEST_CATEGORIES`) whose results are not released yet.
 * - Once: one current version per mark, one message per guardian, channel and version (unique in the database).
 * - Every write locks the mark sheet first, like corrections do, so the two never interleave.
 */
const share = schema.classTestShares;
const msg = schema.classTestShareMessages;
const sheet = schema.markSheets;
const mk = schema.marks;
const ex = schema.examinations;
const paper = schema.examinationSubjects;
const pub = schema.resultPublications;
const en = schema.studentEnrollments;
const stu = schema.students;
const jobs = schema.notificationJobs;

export const CLASS_TEST_SHARE_FLAG = "exams.class_test_share" as const;
const CURRENT = ["shared", "corrected"] as const;

export const isClassTest = (category: string): boolean =>
  (CLASS_TEST_CATEGORIES as readonly string[]).includes(category);

export class ClassTestShareError extends Error {
  constructor(
    readonly reason:
      | "not_class_test"
      | "not_submitted"
      | "archived"
      | "released"
      | "withdrawn"
      | "changed"
      | "nobody"
      | "nothing_shared"
      | "nothing_withdrawn",
  ) {
    super(
      {
        not_class_test:
          "Only class tests can be shared this way. Term and final exams go through approval.",
        not_submitted: "Submit the marks first, then share them.",
        archived: "This examination is archived.",
        released:
          "The results of this test are already released, so parents see those.",
        withdrawn:
          "This test was withdrawn. The owner or principal must allow sharing again.",
        changed: "The marks changed after the preview. Check the new preview.",
        nobody: "Choose at least one student.",
        nothing_shared: "Nothing is shared with parents right now.",
        nothing_withdrawn: "Nothing here is withdrawn.",
      }[reason],
    );
    this.name = "ClassTestShareError";
  }
}

const reasonSchema = z
  .string()
  .trim()
  .min(3, "Give a reason of at least 3 characters.")
  .max(300, "Keep the reason to 300 characters.");
const enrollmentIdsSchema = z.array(idSchema).max(500);

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  sheetId: string,
  newValues: Record<string, unknown>,
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "mark_sheet",
    resourceId: sheetId,
    newValues,
    requestId: context.requestId ?? null,
  });

type SharePaper = NonNullable<Awaited<ReturnType<typeof loadPaper>>> & {
  category: ExaminationCategory;
};

async function sharePaper(
  db: DbExecutor,
  tenantId: string,
  s: SheetRowData,
): Promise<SharePaper | null> {
  const p = await loadPaper(db, tenantId, s.examinationSubjectId);
  if (!p) return null;
  const [row] = await db
    .select({ category: ex.category })
    .from(ex)
    .where(and(eq(ex.tenantId, tenantId), eq(ex.id, p.examinationId)));
  return row ? { ...p, category: row.category } : null;
}

/** Has any result version ever been released for the sheet's group? Withdrawn ones count: a share never replaces them. */
async function everReleased(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
  s: Pick<SheetRowData, "sectionId" | "batchId">,
): Promise<boolean> {
  const [row] = await db
    .select({ id: pub.id })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, tenantId),
        eq(pub.examinationId, examinationId),
        s.sectionId
          ? eq(pub.sectionId, s.sectionId)
          : eq(pub.batchId, s.batchId!),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** The person's own subject in a group they teach today; anything else gets the same "not found" answer. */
async function teachesSheet(
  db: Database,
  context: AccessContext,
  s: SheetRowData,
  subjectId: string,
): Promise<boolean> {
  return (
    can(context, "exams.enter") &&
    (await canTeachGroup(db, context, { ...sheetGroupOf(s), subjectId }))
  );
}

async function teacherSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<{ s: SheetRowData; p: SharePaper }> {
  assertCan(context, "exams.enter");
  const s = await findSheet(db, context.tenantId, sheetId);
  const p = s && (await sharePaper(db, context.tenantId, s));
  if (!s || !p || !(await teachesSheet(db, context, s, p.subjectId)))
    throw new MarkSheetUnavailableError();
  return { s, p };
}

/** Why this sheet cannot be shared now, or null. */
async function refusal(
  db: DbExecutor,
  tenantId: string,
  s: SheetRowData,
  p: SharePaper,
): Promise<ClassTestShareError["reason"] | null> {
  if (!isClassTest(p.category)) return "not_class_test";
  if (p.examArchived) return "archived";
  if (s.status === "draft") return "not_submitted";
  if (await everReleased(db, tenantId, p.examinationId, s)) return "released";
  const [blocked] = await db
    .select({ id: share.id })
    .from(share)
    .where(
      and(
        eq(share.tenantId, tenantId),
        eq(share.markSheetId, s.id),
        eq(share.status, "withdrawn"),
        eq(share.withdrawScope, "sheet"),
        sql`${share.allowedAgainAt} is null`,
      ),
    )
    .limit(1);
  return blocked ? "withdrawn" : null;
}

export type ShareLineState =
  /** Not shared yet. */
  | "new"
  /** Parents already see exactly this mark. */
  | "already"
  /** Withdrawn for this student and not allowed again. */
  | "withdrawn"
  /** The enrollment is hidden from guardians. */
  | "hidden";

type Line = {
  markId: string;
  enrollmentId: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  absent: boolean;
  marks: string | null;
  correctionId: string | null;
  state: ShareLineState;
  latest: {
    id: string;
    version: number;
    absent: boolean;
    marks: string | null;
  } | null;
};

/** The marked students of a sheet with what parents see now. */
async function sheetLines(
  db: DbExecutor,
  tenantId: string,
  sheetId: string,
): Promise<Line[]> {
  const rows = await db
    .select({
      markId: mk.id,
      enrollmentId: mk.enrollmentId,
      studentId: en.studentId,
      fullName: stu.fullName,
      admissionNumber: stu.admissionNumber,
      absent: mk.absent,
      marks: mk.marksObtained,
      correctionId: mk.correctionId,
      visible: en.visibleToGuardians,
    })
    .from(mk)
    .innerJoin(
      en,
      and(eq(en.tenantId, mk.tenantId), eq(en.id, mk.enrollmentId)),
    )
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .where(and(eq(mk.tenantId, tenantId), eq(mk.markSheetId, sheetId)))
    .orderBy(asc(stu.fullName), asc(mk.enrollmentId));
  const versions = await db
    .select({
      id: share.id,
      markId: share.markId,
      version: share.version,
      status: share.status,
      absent: share.absent,
      marks: share.marks,
      allowedAgainAt: share.allowedAgainAt,
    })
    .from(share)
    .where(and(eq(share.tenantId, tenantId), eq(share.markSheetId, sheetId)))
    .orderBy(asc(share.version));
  const latest = new Map(versions.map((v) => [v.markId, v]));
  return rows.map(({ visible, ...r }) => {
    const v = latest.get(r.markId) ?? null;
    const current = v?.status === "shared" || v?.status === "corrected";
    return {
      ...r,
      state: current
        ? "already"
        : v?.status === "withdrawn" && !v.allowedAgainAt
          ? "withdrawn"
          : visible
            ? "new"
            : "hidden",
      latest: v && {
        id: v.id,
        version: v.version,
        absent: v.absent,
        marks: v.marks,
      },
    };
  });
}

const choose = (lines: Line[], enrollmentIds: string[] | null): Line[] => {
  if (enrollmentIds === null) return lines;
  const wanted = new Set(enrollmentIds);
  const chosen = lines.filter((l) => wanted.has(l.enrollmentId));
  // An id that is not on this sheet is another class's or another institute's: nothing is shared.
  if (chosen.length !== wanted.size) throw new MarkSheetUnavailableError();
  return chosen;
};

/** Ties "share" to the marks the teacher saw. The sharing state is left out, so a double click is a repeat, not a change. */
const fingerprint = (lines: Line[]) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        lines
          .map((l) => [l.enrollmentId, l.absent, l.marks])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    )
    .digest("hex");

async function channelsFor(
  db: DbExecutor,
  tenantId: string,
  event: ResultNotificationEvent,
): Promise<NotificationChannel[]> {
  const settings = await loadInstituteSettings(db, tenantId);
  return NOTIFICATION_CHANNELS.filter((c) => settings.switches[event][c]);
}

/** Null: send now or after quiet hours. Otherwise why this guardian gets no message. */
function skipReasonFor(
  channel: NotificationChannel,
  r: RecipientCheck,
): string | null {
  if (r.decision.kind === "skip") return r.decision.reason;
  if (channel === "whatsapp" && !toWhatsAppNumber(r.phone))
    return "no_whatsapp_number";
  if (channel === "email" && !r.email) return "no_email";
  return null;
}

/** Why nobody gets a message on this channel, or null. Parents see shared marks in the portal either way. */
const NOT_SET_UP = {
  whatsapp: "no_whatsapp_account",
  email: "email_not_set_up",
} as const;
async function channelClosed(
  db: DbExecutor,
  tenantId: string,
  channel: NotificationChannel,
): Promise<string | null> {
  return (await canMessageParents(db as Database, tenantId, channel))
    ? null
    : NOT_SET_UP[channel];
}

export type SharePreview = {
  sheetId: string;
  fingerprint: string;
  students: {
    enrollmentId: string;
    fullName: string;
    admissionNumber: string | null;
    absent: boolean;
    marks: string | null;
    state: ShareLineState;
    /** For a student who will be shared: how many guardians get a message, and why the others do not. */
    messages: number;
    skipped: string[];
  }[];
  counts: { share: number; already: number; leftOut: number; messages: number };
  /** The institute cannot send WhatsApp messages: parents only see the marks in the portal. */
  noWhatsAppAccount: boolean;
};

/** What sharing would do now, for one student, several, or the whole sheet (`null`). Reads only. */
export async function previewClassTestShare(
  db: Database,
  context: AccessContext,
  input: { sheetId: string; enrollmentIds: string[] | null },
): Promise<SharePreview> {
  const { s, p } = await teacherSheet(db, context, input.sheetId);
  await assertFeature(db, context.tenantId, CLASS_TEST_SHARE_FLAG);
  const why = await refusal(db, context.tenantId, s, p);
  if (why) throw new ClassTestShareError(why);
  const ids =
    input.enrollmentIds && enrollmentIdsSchema.parse(input.enrollmentIds);
  const lines = choose(await sheetLines(db, context.tenantId, s.id), ids);
  if (lines.length === 0) throw new ClassTestShareError("nobody");
  const channels = await channelsFor(db, context.tenantId, "result");
  const closed = new Map<NotificationChannel, string | null>();
  for (const channel of ["whatsapp", ...channels] as const)
    if (!closed.has(channel))
      closed.set(channel, await channelClosed(db, context.tenantId, channel));
  const at = new Date();
  const students: SharePreview["students"] = [];
  for (const l of lines) {
    let count = 0;
    // Result messages switched off for the whole institute: say so, not "no one to send to".
    const skipped: string[] =
      l.state === "new" && channels.length === 0 ? ["institute_off"] : [];
    if (l.state === "new")
      for (const channel of channels)
        for (const r of await checkRecipients(db, {
          tenantId: context.tenantId,
          studentId: l.studentId,
          event: "result",
          channel,
          at,
        })) {
          const reason = closed.get(channel) ?? skipReasonFor(channel, r);
          if (reason) skipped.push(reason);
          else count += 1;
        }
    students.push({
      enrollmentId: l.enrollmentId,
      fullName: l.fullName,
      admissionNumber: l.admissionNumber,
      absent: l.absent,
      marks: l.marks,
      state: l.state,
      messages: count,
      skipped,
    });
  }
  const having = (state: ShareLineState) =>
    lines.filter((l) => l.state === state).length;
  return {
    sheetId: s.id,
    fingerprint: fingerprint(lines),
    students,
    counts: {
      share: having("new"),
      already: having("already"),
      leftOut: having("withdrawn") + having("hidden"),
      messages: students.reduce((n, x) => n + x.messages, 0),
    },
    noWhatsAppAccount: Boolean(closed.get("whatsapp")),
  };
}

type MessageCounts = { queued: number; skipped: number };

/** One message per guardian and channel for a new version, inside the caller's transaction. */
async function queueMessages(
  tx: DbExecutor,
  input: {
    tenantId: string;
    userId: string;
    shareId: string;
    studentId: string;
    event: ResultNotificationEvent;
  },
): Promise<MessageCounts> {
  const counts: MessageCounts = { queued: 0, skipped: 0 };
  const at = new Date();
  for (const channel of await channelsFor(tx, input.tenantId, input.event)) {
    const closed = await channelClosed(tx, input.tenantId, channel);
    for (const r of await checkRecipients(tx, {
      tenantId: input.tenantId,
      studentId: input.studentId,
      event: input.event,
      channel,
      at,
    })) {
      const skipReason =
        closed ??
        skipReasonFor(channel, r) ??
        ((await alreadyTold(tx, input, r.guardianId, channel))
          ? "already_told"
          : null);
      const [created] = await tx
        .insert(msg)
        .values({
          tenantId: input.tenantId,
          shareId: input.shareId,
          guardianId: r.guardianId,
          event: input.event,
          channel,
          maskedDestination: maskDestination(
            channel,
            channel === "whatsapp" ? r.phone : r.email,
          ),
          status: "skipped",
          skipReason: skipReason ?? "pending",
        })
        .onConflictDoNothing()
        .returning({ id: msg.id });
      if (!created) continue;
      if (skipReason) {
        counts.skipped += 1;
        continue;
      }
      const job = await enqueueJob(tx, {
        tenantId: input.tenantId,
        event: input.event,
        channel,
        resourceType: CLASS_TEST_SHARE_JOB,
        resourceId: created.id,
        idempotencyKey: `class_test:${input.shareId}:${r.guardianId}`,
        createdByUserId: input.userId,
      });
      await tx
        .update(msg)
        .set({ status: "queued", skipReason: null, jobId: job.id })
        .where(and(eq(msg.tenantId, input.tenantId), eq(msg.id, created.id)));
      counts.queued += 1;
    }
  }
  return counts;
}

/** Was this guardian's last message on this channel about this very mark? (Withdrawn, then shared again unchanged.) */
async function alreadyTold(
  tx: DbExecutor,
  input: { tenantId: string; shareId: string },
  guardianId: string,
  channel: NotificationChannel,
): Promise<boolean> {
  const result = await tx.execute<{ same: boolean }>(sql`
    select (o.absent, o.marks) is not distinct from (n.absent, n.marks) as same
    from class_test_shares n
    join class_test_shares o on o.tenant_id = n.tenant_id and o.mark_id = n.mark_id and o.version < n.version
    join class_test_share_messages m on m.tenant_id = o.tenant_id and m.share_id = o.id
      and m.guardian_id = ${guardianId} and m.channel = ${channel} and m.status = 'queued'
    join notification_jobs j on j.tenant_id = m.tenant_id and j.id = m.job_id and j.status <> 'failed'
    where n.tenant_id = ${input.tenantId} and n.id = ${input.shareId}
    order by o.version desc limit 1`);
  return result.rows[0]?.same ?? false;
}

async function insertShare(
  tx: DbExecutor,
  context: AccessContext,
  s: SheetRowData,
  rules: PaperRules,
  l: Pick<
    Line,
    | "markId"
    | "enrollmentId"
    | "studentId"
    | "absent"
    | "marks"
    | "correctionId"
    | "latest"
  >,
): Promise<MessageCounts & { corrected: boolean }> {
  const corrected =
    l.latest !== null &&
    (l.latest.absent !== l.absent || l.latest.marks !== l.marks);
  const e = evaluate({ absent: l.absent, marks: l.marks }, rules);
  const [row] = await tx
    .insert(share)
    .values({
      tenantId: context.tenantId,
      markSheetId: s.id,
      examinationSubjectId: s.examinationSubjectId,
      branchProgramId: s.branchProgramId,
      branchId: s.branchId,
      markId: l.markId,
      enrollmentId: l.enrollmentId,
      studentId: l.studentId,
      version: (l.latest?.version ?? 0) + 1,
      status: corrected ? "corrected" : "shared",
      absent: l.absent,
      marks: l.marks,
      maxMarks: rules.maxMarks,
      grade: e.state === "not_entered" ? null : e.grade,
      passed: e.state === "not_entered" ? null : e.passed,
      correctionId: corrected ? l.correctionId : null,
      sharedByUserId: context.userId,
    })
    .returning({ id: share.id });
  const counts = await queueMessages(tx, {
    tenantId: context.tenantId,
    userId: context.userId,
    shareId: row!.id,
    studentId: l.studentId,
    event: corrected ? "result_corrected" : "result",
  });
  return { ...counts, corrected };
}

export type ShareOutcome = {
  shared: number;
  already: number;
  leftOut: number;
  queued: number;
};

/**
 * Shares the previewed marks. Marks that parents already see are counted and left alone, so repeating it adds nothing.
 * Refused when any chosen mark changed since the preview.
 */
export async function shareClassTest(
  db: Database,
  context: AccessContext,
  input: {
    sheetId: string;
    enrollmentIds: string[] | null;
    fingerprint: string;
  },
): Promise<ShareOutcome> {
  await teacherSheet(db, context, input.sheetId);
  const ids =
    input.enrollmentIds && enrollmentIdsSchema.parse(input.enrollmentIds);
  return db.transaction(async (tx) => {
    const s = await findSheet(tx, context.tenantId, input.sheetId, "update");
    const p = s && (await sharePaper(tx, context.tenantId, s));
    if (!s || !p) throw new MarkSheetUnavailableError();
    await assertFeature(tx, context.tenantId, CLASS_TEST_SHARE_FLAG);
    const why = await refusal(tx, context.tenantId, s, p);
    if (why) throw new ClassTestShareError(why);
    const lines = choose(await sheetLines(tx, context.tenantId, s.id), ids);
    if (lines.length === 0) throw new ClassTestShareError("nobody");
    if (fingerprint(lines) !== input.fingerprint)
      throw new ClassTestShareError("changed");
    const rules = await paperRules(tx, context.tenantId, p);
    const outcome: ShareOutcome = {
      shared: 0,
      already: lines.filter((l) => l.state === "already").length,
      leftOut: lines.filter(
        (l) => l.state === "withdrawn" || l.state === "hidden",
      ).length,
      queued: 0,
    };
    for (const l of lines.filter((x) => x.state === "new")) {
      const r = await insertShare(tx, context, s, rules, l);
      outcome.shared += 1;
      outcome.queued += r.queued;
    }
    if (outcome.shared > 0)
      await audit(tx, context, "class_test.shared", s.id, {
        examinationId: p.examinationId,
        subjectId: p.subjectId,
        ...sheetGroupOf(s),
        wholeGroup: ids === null,
        ...outcome,
      });
    return outcome;
  });
}

/**
 * May this teacher correct this mark themselves? Only a class-test mark they shared, that parents still see, while the
 * sheet waits for approval. After approval the usual rules apply. Works with the switch off: a wrong mark must not stay.
 */
export async function mayCorrectOwnShare(
  db: Database,
  context: AccessContext,
  s: SheetRowData,
  markId: string,
): Promise<boolean> {
  if (s.status !== "submitted") return false;
  const p = await sharePaper(db, context.tenantId, s);
  if (!p || !isClassTest(p.category)) return false;
  const rows = await db
    .select({ status: share.status, by: share.sharedByUserId })
    .from(share)
    .where(and(eq(share.tenantId, context.tenantId), eq(share.markId, markId)));
  return (
    rows.some((r) => r.status === "shared" || r.status === "corrected") &&
    rows.some((r) => r.by === context.userId) &&
    (await teachesSheet(db, context, s, p.subjectId))
  );
}

/**
 * After a correction, inside its transaction: when parents see the old mark, replaces it with the corrected one and
 * queues one correction message per guardian. Does nothing once the results are released (ADR-0048 takes over).
 */
export async function shareCorrection(
  tx: DbExecutor,
  context: AccessContext,
  s: SheetRowData,
  markId: string,
): Promise<boolean> {
  const line = (await sheetLines(tx, context.tenantId, s.id)).find(
    (l) => l.markId === markId,
  );
  if (!line?.latest || line.state !== "already") return false;
  const p = await sharePaper(tx, context.tenantId, s);
  if (!p || (await everReleased(tx, context.tenantId, p.examinationId, s)))
    return false;
  await tx
    .update(share)
    .set({ status: "superseded", supersededAt: sql`now()` })
    .where(
      and(eq(share.tenantId, context.tenantId), eq(share.id, line.latest.id)),
    );
  await cancelUnsent(tx, context.tenantId, [line.latest.id]);
  const r = await insertShare(
    tx,
    context,
    s,
    await paperRules(tx, context.tenantId, p),
    line,
  );
  await audit(tx, context, "class_test.correction_shared", s.id, {
    examinationId: p.examinationId,
    subjectId: p.subjectId,
    markId,
    version: line.latest.version + 1,
    queued: r.queued,
  });
  return true;
}

/** Cancels the messages of these versions that have not been sent. */
async function cancelUnsent(
  tx: DbExecutor,
  tenantId: string,
  shareIds: string[],
): Promise<number> {
  if (shareIds.length === 0) return 0;
  const cancelled = await tx
    .update(jobs)
    .set({
      status: "cancelled",
      finishedAt: sql`now()`,
      lastErrorCode: "cancelled",
    })
    .where(
      and(
        eq(jobs.tenantId, tenantId),
        eq(jobs.status, "queued"),
        inArray(
          jobs.id,
          tx
            .select({ id: msg.jobId })
            .from(msg)
            .where(
              and(
                eq(msg.tenantId, tenantId),
                inArray(msg.shareId, shareIds),
                eq(msg.status, "queued"),
              ),
            ),
        ),
      ),
    )
    .returning({ id: jobs.id });
  if (cancelled.length)
    await tx
      .update(msg)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(msg.tenantId, tenantId),
          inArray(
            msg.jobId,
            cancelled.map((c) => c.id),
          ),
        ),
      );
  return cancelled.length;
}

/** The sheet for an owner's or principal's action: `exams.publish` in its branch, locked. */
async function sheetToOversee(
  tx: DbExecutor,
  context: AccessContext,
  sheetId: string,
): Promise<SheetRowData> {
  const s = await findSheet(tx, context.tenantId, sheetId, "update");
  if (!s || !canAccessBranch(context, s.branchId))
    throw new MarkSheetUnavailableError();
  return s;
}

/** Hides shared marks from parents: one student's, or the whole test (`null`). Unsent messages are cancelled. */
export async function withdrawClassTestShare(
  db: Database,
  context: AccessContext,
  input: { sheetId: string; enrollmentId: string | null; reason: string },
): Promise<{ withdrawn: number; messagesCancelled: number }> {
  assertCan(context, "exams.publish");
  const reason = reasonSchema.parse(input.reason);
  const enrollmentId =
    input.enrollmentId === null ? null : idSchema.parse(input.enrollmentId);
  return db.transaction(async (tx) => {
    const s = await sheetToOversee(tx, context, input.sheetId);
    const rows = await tx
      .update(share)
      .set({
        status: "withdrawn",
        withdrawnAt: sql`now()`,
        withdrawnByUserId: context.userId,
        withdrawReason: reason,
        withdrawScope: enrollmentId === null ? "sheet" : "student",
      })
      .where(
        and(
          eq(share.tenantId, context.tenantId),
          eq(share.markSheetId, s.id),
          inArray(share.status, [...CURRENT]),
          enrollmentId === null
            ? undefined
            : eq(share.enrollmentId, enrollmentId),
        ),
      )
      .returning({ id: share.id });
    if (rows.length === 0) throw new ClassTestShareError("nothing_shared");
    const messagesCancelled = await cancelUnsent(
      tx,
      context.tenantId,
      rows.map((r) => r.id),
    );
    await audit(tx, context, "class_test.withdrawn", s.id, {
      paperId: s.examinationSubjectId,
      ...sheetGroupOf(s),
      scope: enrollmentId === null ? "sheet" : "student",
      ...(enrollmentId === null ? {} : { enrollmentId }),
      withdrawn: rows.length,
      messagesCancelled,
      reason,
    });
    return { withdrawn: rows.length, messagesCancelled };
  });
}

/** Lets the teacher share a withdrawn test again. Shares nothing by itself. */
export async function allowClassTestShareAgain(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<{ allowed: number }> {
  assertCan(context, "exams.publish");
  return db.transaction(async (tx) => {
    const s = await sheetToOversee(tx, context, sheetId);
    const rows = await tx
      .update(share)
      .set({ allowedAgainAt: sql`now()`, allowedAgainByUserId: context.userId })
      .where(
        and(
          eq(share.tenantId, context.tenantId),
          eq(share.markSheetId, s.id),
          eq(share.status, "withdrawn"),
          sql`${share.allowedAgainAt} is null`,
        ),
      )
      .returning({ id: share.id });
    if (rows.length === 0) throw new ClassTestShareError("nothing_withdrawn");
    await audit(tx, context, "class_test.sharing_allowed", s.id, {
      paperId: s.examinationSubjectId,
      ...sheetGroupOf(s),
      students: rows.length,
    });
    return { allowed: rows.length };
  });
}

export type SheetShareView = {
  /** The subject teacher may share now. */
  canShare: boolean;
  /** Why the subject teacher cannot share now, for the screen; null when they can, or when it is not theirs. */
  blocked: ClassTestShareError["reason"] | null;
  /** `exams.publish` in the branch. */
  canWithdraw: boolean;
  /** Something is withdrawn and not allowed again. */
  hasWithdrawn: boolean;
  /** Marks this teacher may correct themselves. */
  correctable: string[];
  students: {
    enrollmentId: string;
    markId: string;
    fullName: string;
    state: ShareLineState;
    corrected: boolean;
    sharedAt: Date | null;
  }[];
  /** The results are released: parents see those, not the shares. */
  released: boolean;
};

/**
 * The sharing section of a mark sheet, or null when there is nothing to show: not a class test, or the switch is off
 * and nothing was ever shared. The caller has already checked that the person may read the sheet.
 */
export async function sheetShareView(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<SheetShareView | null> {
  const s = await findSheet(db, context.tenantId, sheetId);
  const p = s && (await sharePaper(db, context.tenantId, s));
  if (!s || !p || !isClassTest(p.category)) return null;
  const teaches = await teachesSheet(db, context, s, p.subjectId);
  const canWithdraw =
    can(context, "exams.publish") && canAccessBranch(context, s.branchId);
  if (!teaches && !canWithdraw) return null;
  const on = await isFeatureEnabled(
    db,
    context.tenantId,
    CLASS_TEST_SHARE_FLAG,
  );
  const versions = await db
    .select({
      markId: share.markId,
      status: share.status,
      by: share.sharedByUserId,
      sharedAt: share.sharedAt,
    })
    .from(share)
    .where(
      and(eq(share.tenantId, context.tenantId), eq(share.markSheetId, s.id)),
    )
    .orderBy(asc(share.version));
  if (versions.length === 0 && !(on && teaches)) return null;
  const lines = await sheetLines(db, context.tenantId, s.id);
  const why = await refusal(db, context.tenantId, s, p);
  const latest = new Map(versions.map((v) => [v.markId, v]));
  const mine = new Set(
    versions.filter((v) => v.by === context.userId).map((v) => v.markId),
  );
  return {
    canShare: teaches && on && why === null,
    blocked: teaches && on ? why : null,
    canWithdraw,
    hasWithdrawn: lines.some((l) => l.state === "withdrawn"),
    correctable:
      // Someone who may approve already has the usual correction form.
      teaches && s.status === "submitted" && !can(context, "exams.approve")
        ? lines
            .filter((l) => l.state === "already" && mine.has(l.markId))
            .map((l) => l.markId)
        : [],
    students: lines.map((l) => ({
      enrollmentId: l.enrollmentId,
      markId: l.markId,
      fullName: l.fullName,
      state: l.state,
      corrected: latest.get(l.markId)?.status === "corrected",
      sharedAt:
        l.state === "already" ? (latest.get(l.markId)?.sharedAt ?? null) : null,
    })),
    released: await everReleased(db, context.tenantId, p.examinationId, s),
  };
}

export type SharedTestRow = {
  sheetId: string;
  examName: string;
  subjectName: string;
  groupLabel: string;
  branchName: string;
  sharedBy: string;
  lastSharedAt: Date;
  visible: number;
  corrected: number;
  withdrawn: number;
  messages: { waiting: number; sent: number; failed: number; skipped: number };
};

/** Every class test that was shared, newest first (`exams.publish`, in the person's branches). */
export async function listSharedClassTests(
  db: Database,
  context: AccessContext,
): Promise<SharedTestRow[]> {
  assertCan(context, "exams.publish");
  const scope = context.branchScope;
  if (scope.kind !== "all" && scope.branchIds.size === 0) return [];
  const last = sql<Date>`max(${share.sharedAt})`.mapWith(share.sharedAt);
  const count = (where: ReturnType<typeof sql>) =>
    sql<number>`count(*) filter (where ${where})::int`;
  const rows = await db
    .select({
      sheetId: share.markSheetId,
      examName: ex.name,
      subjectName: schema.subjects.name,
      groupLabel: sql<string>`coalesce(${schema.schoolClasses.name} || ' ' || ${schema.schoolSections.name}, ${schema.coachingCourses.name} || ' – ' || ${schema.coachingBatches.name})`,
      branchName: schema.branches.name,
      sharedBy: sql<string>`string_agg(distinct ${schema.users.name}, ', ') filter (where ${share.correctionId} is null)`,
      lastSharedAt: last,
      visible: count(sql`${share.status} in ('shared', 'corrected')`),
      corrected: count(sql`${share.status} = 'corrected'`),
      withdrawn: count(
        sql`${share.status} = 'withdrawn' and ${share.allowedAgainAt} is null`,
      ),
    })
    .from(share)
    .innerJoin(
      paper,
      and(
        eq(paper.tenantId, share.tenantId),
        eq(paper.id, share.examinationSubjectId),
      ),
    )
    .innerJoin(
      ex,
      and(eq(ex.tenantId, paper.tenantId), eq(ex.id, paper.examinationId)),
    )
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, paper.tenantId),
        eq(schema.subjects.id, paper.subjectId),
      ),
    )
    .innerJoin(
      sheet,
      and(eq(sheet.tenantId, share.tenantId), eq(sheet.id, share.markSheetId)),
    )
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, share.tenantId),
        eq(schema.branches.id, share.branchId),
      ),
    )
    .innerJoin(schema.users, eq(schema.users.id, share.sharedByUserId))
    .leftJoin(
      schema.schoolSections,
      and(
        eq(schema.schoolSections.tenantId, sheet.tenantId),
        eq(schema.schoolSections.id, sheet.sectionId),
      ),
    )
    .leftJoin(
      schema.schoolClasses,
      and(
        eq(schema.schoolClasses.tenantId, schema.schoolSections.tenantId),
        eq(schema.schoolClasses.id, schema.schoolSections.classId),
      ),
    )
    .leftJoin(
      schema.coachingBatches,
      and(
        eq(schema.coachingBatches.tenantId, sheet.tenantId),
        eq(schema.coachingBatches.id, sheet.batchId),
      ),
    )
    .leftJoin(
      schema.coachingCourses,
      and(
        eq(schema.coachingCourses.tenantId, schema.coachingBatches.tenantId),
        eq(schema.coachingCourses.id, schema.coachingBatches.courseId),
      ),
    )
    .where(
      and(
        eq(share.tenantId, context.tenantId),
        scope.kind === "all"
          ? undefined
          : inArray(share.branchId, [...scope.branchIds]),
      ),
    )
    .groupBy(
      share.markSheetId,
      ex.name,
      schema.subjects.name,
      schema.schoolClasses.name,
      schema.schoolSections.name,
      schema.coachingCourses.name,
      schema.coachingBatches.name,
      schema.branches.name,
    )
    .orderBy(desc(last))
    .limit(200);
  if (rows.length === 0) return [];
  const sent = await db
    .select({
      sheetId: share.markSheetId,
      waiting: count(
        sql`${msg.status} = 'queued' and ${jobs.status} in ('queued', 'running')`,
      ),
      sent: count(sql`${jobs.status} = 'succeeded'`),
      failed: count(sql`${jobs.status} = 'failed'`),
      skipped: count(sql`${msg.status} = 'skipped'`),
    })
    .from(msg)
    .innerJoin(
      share,
      and(eq(share.tenantId, msg.tenantId), eq(share.id, msg.shareId)),
    )
    .leftJoin(
      jobs,
      and(eq(jobs.tenantId, msg.tenantId), eq(jobs.id, msg.jobId)),
    )
    .where(
      and(
        eq(msg.tenantId, context.tenantId),
        inArray(
          share.markSheetId,
          rows.map((r) => r.sheetId),
        ),
      ),
    )
    .groupBy(share.markSheetId);
  const bySheet = new Map(sent.map(({ sheetId, ...m }) => [sheetId, m]));
  return rows.map((r) => ({
    ...r,
    sharedBy: r.sharedBy ?? "",
    messages: bySheet.get(r.sheetId) ?? {
      waiting: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    },
  }));
}
