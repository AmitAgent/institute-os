import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  EARLY_WARNING_KINDS,
  type EarlyWarningEvidence,
  type EarlyWarningKind,
  type EarlyWarningStatus,
} from "@/lib/db/schema/early-warning";
import { writeAuditLog } from "@/modules/audit";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { shiftDay } from "@/modules/attendance/sessions";
import {
  canTeachGroup,
  institutionToday,
  listMyTeacherAssignments,
} from "@/modules/staff";
import {
  attendanceLow,
  consecutiveAbsences,
  DEFAULT_THRESHOLDS,
  marksDrop,
  newerThan,
  type AttendanceMark,
  type ExamResult,
  type Thresholds,
} from "./early-warning-rules";

/**
 * Early-warning indicators (Phase 74, ADR-0079). Fixed rules read submitted registers and published marks only and
 * raise a flag with its evidence; a teacher of the student's group (or a reviewer with `homework.review` for the
 * branch) records what was done. Nothing automatic follows, and nothing here is ever shown to a student or a family.
 */
export const EARLY_WARNING_FLAG = "students.early_warning" as const;
const ewf = schema.earlyWarningFlags;
const ews = schema.earlyWarningSettings;
const idSchema = z.uuid();

export class EarlyWarningError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "EarlyWarningError";
  }
}

// ------------------------------------------------------------------ settings

export async function loadThresholds(
  db: Database,
  tenantId: string,
): Promise<Thresholds> {
  const [row] = await db.select().from(ews).where(eq(ews.tenantId, tenantId));
  return row
    ? {
        attendanceDays: row.attendanceDays,
        attendanceBelowPercent: row.attendanceBelowPercent,
        minSessions: row.minSessions,
        consecutiveAbsences: row.consecutiveAbsences,
        marksDropPercent: row.marksDropPercent,
      }
    : { ...DEFAULT_THRESHOLDS };
}

export const thresholdsSchema = z.object({
  attendanceDays: z.coerce.number().int().min(7).max(180),
  attendanceBelowPercent: z.coerce.number().int().min(10).max(100),
  minSessions: z.coerce.number().int().min(1).max(200),
  consecutiveAbsences: z.coerce.number().int().min(2).max(30),
  marksDropPercent: z.coerce.number().int().min(5).max(100),
});

export async function getThresholds(
  db: Database,
  context: AccessContext,
): Promise<Thresholds | null> {
  if (!can(context, "early_warning.manage")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, EARLY_WARNING_FLAG)))
    return null;
  return loadThresholds(db, context.tenantId);
}

export async function saveThresholds(
  db: Database,
  context: AccessContext,
  input: z.input<typeof thresholdsSchema>,
): Promise<void> {
  if (!can(context, "early_warning.manage"))
    throw new EarlyWarningError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, EARLY_WARNING_FLAG);
  const d = thresholdsSchema.parse(input);
  await db.transaction(async (tx) => {
    await tx
      .insert(ews)
      .values({
        tenantId: context.tenantId,
        ...d,
        changedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: ews.tenantId,
        set: { ...d, changedByUserId: context.userId },
      });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "early_warning_settings.saved",
      resourceType: "early_warning_settings",
      resourceId: context.tenantId,
      newValues: d,
      requestId: context.requestId ?? null,
    });
  });
}

// ---------------------------------------------------------------------- scan

type Enrollment = { id: string; studentId: string; branchId: string };

/** Submitted registers only, from `from` on, per enrollment. */
async function attendanceMarks(
  db: Database,
  tenantId: string,
  ids: string[],
  from: string,
): Promise<Map<string, AttendanceMark[]>> {
  const out = new Map<string, AttendanceMark[]>();
  if (!ids.length) return out;
  const rows = await db.execute<{
    enrollment_id: string;
    on: string;
    status: AttendanceMark["status"];
  }>(sql`
    select r.enrollment_id, s.session_date::text as on, r.status
    from attendance_records r
    join attendance_sessions s on s.tenant_id = r.tenant_id and s.id = r.session_id
    where r.tenant_id = ${tenantId} and s.status = 'submitted' and s.session_date >= ${from}::date
      and r.enrollment_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`);
  for (const r of rows.rows) {
    const list = out.get(r.enrollment_id) ?? [];
    list.push({ on: r.on, status: r.status });
    out.set(r.enrollment_id, list);
  }
  return out;
}

/** One percentage per published examination: the student's marks over the papers they sat (absent papers left out). */
async function examResults(
  db: Database,
  tenantId: string,
  ids: string[],
): Promise<Map<string, ExamResult[]>> {
  const out = new Map<string, ExamResult[]>();
  if (!ids.length) return out;
  const rows = await db.execute<{
    enrollment_id: string;
    exam: string;
    on: string;
    percent: string;
  }>(sql`
    select m.enrollment_id, e.name as exam,
      coalesce(e.ends_on, e.starts_on, max(es.held_on), max(ms.published_at)::date)::text as on,
      round(100 * sum(m.marks_obtained) / nullif(sum(es.max_marks), 0), 1)::text as percent
    from marks m
    join mark_sheets ms on ms.tenant_id = m.tenant_id and ms.id = m.mark_sheet_id and ms.status = 'published'
    join examination_subjects es on es.tenant_id = m.tenant_id and es.id = m.examination_subject_id
    join examinations e on e.tenant_id = es.tenant_id and e.id = es.examination_id and e.archived_at is null
    where m.tenant_id = ${tenantId} and not m.absent
      and m.enrollment_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    group by m.enrollment_id, e.id, e.name, e.ends_on, e.starts_on`);
  for (const r of rows.rows) {
    if (r.percent === null) continue;
    const list = out.get(r.enrollment_id) ?? [];
    list.push({ exam: r.exam, on: r.on, percent: Number(r.percent) });
    out.set(r.enrollment_id, list);
  }
  return out;
}

export type ScanResult = { raised: number; stillOpen: number };

/**
 * Runs the rules for one institute's active enrollments. A flag already open for the enrollment and kind is left as
 * it is; after a review, a new flag needs evidence newer than the review day.
 */
export async function scanInstitute(
  db: Database,
  tenantId: string,
  now: Date = new Date(),
): Promise<ScanResult> {
  const result: ScanResult = { raised: 0, stillOpen: 0 };
  if (!(await isFeatureEnabled(db, tenantId, EARLY_WARNING_FLAG)))
    return result;
  const t = await loadThresholds(db, tenantId);
  const today = await institutionToday(db, tenantId, now);
  const en = schema.studentEnrollments;
  const enrollments: Enrollment[] = await db
    .select({ id: en.id, studentId: en.studentId, branchId: en.branchId })
    .from(en)
    .where(and(eq(en.tenantId, tenantId), eq(en.status, "active")));
  const ids = enrollments.map((e) => e.id);
  const from = shiftDay(today, -(t.attendanceDays - 1));
  const lookback = shiftDay(today, -Math.max(t.attendanceDays, 90));
  const [marksBy, examsBy, flags] = await Promise.all([
    attendanceMarks(db, tenantId, ids, lookback),
    examResults(db, tenantId, ids),
    db
      .select({
        enrollmentId: ewf.enrollmentId,
        kind: ewf.kind,
        status: ewf.status,
        reviewedOn: sql<
          string | null
        >`((${ewf.reviewedAt} at time zone coalesce((select timezone from tenant_settings where tenant_id = ${tenantId}), 'UTC'))::date)::text`,
      })
      .from(ewf)
      .where(eq(ewf.tenantId, tenantId))
      .orderBy(desc(ewf.createdAt)),
  ]);
  for (const e of enrollments) {
    const marks = marksBy.get(e.id) ?? [];
    const found: EarlyWarningEvidence[] = [
      attendanceLow(marks, { from, to: today }, t),
      consecutiveAbsences(marks, t),
      marksDrop(examsBy.get(e.id) ?? [], t),
    ].filter((x): x is EarlyWarningEvidence => x !== null);
    for (const evidence of found) {
      const mine = flags.filter(
        (f) => f.enrollmentId === e.id && f.kind === evidence.kind,
      );
      if (mine.some((f) => f.status === "open")) {
        result.stillOpen += 1;
        continue;
      }
      const lastReview = mine.find((f) => f.reviewedOn)?.reviewedOn ?? null;
      if (!newerThan(evidence, lastReview)) continue;
      const inserted = await db
        .insert(ewf)
        .values({
          tenantId,
          studentId: e.studentId,
          enrollmentId: e.id,
          branchId: e.branchId,
          kind: evidence.kind,
          evidence,
          raisedOn: today,
        })
        .onConflictDoNothing()
        .returning({ id: ewf.id });
      if (inserted.length) result.raised += 1;
    }
  }
  return result;
}

/** Background job: every institute with the switch on. */
export async function scanAllInstitutes(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const rows = await db.execute<{ tenant_id: string }>(sql`
    select tenant_id from institute_feature_flags where key = ${EARLY_WARNING_FLAG} and enabled`);
  let raised = 0;
  for (const r of rows.rows)
    raised += (await scanInstitute(db, r.tenant_id, now)).raised;
  return raised;
}

/** "Scan now" from the list page (`early_warning.manage`). */
export async function scanNow(
  db: Database,
  context: AccessContext,
): Promise<ScanResult> {
  if (!can(context, "early_warning.manage"))
    throw new EarlyWarningError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, EARLY_WARNING_FLAG);
  const result = await scanInstitute(db, context.tenantId);
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "early_warning.scanned",
    resourceType: "early_warning_settings",
    resourceId: context.tenantId,
    newValues: result,
    requestId: context.requestId ?? null,
  });
  return result;
}

// ----------------------------------------------------------------- reviewing

/** Enrollments in groups the person teaches today (for someone without `homework.review`). */
async function taughtEnrollments(
  db: Database,
  context: AccessContext,
): Promise<string[]> {
  const mine = await listMyTeacherAssignments(db, context);
  const sections = new Set<string>();
  const batches = new Set<string>();
  for (const a of mine) {
    if (
      a.sectionId &&
      (await canTeachGroup(db, context, { sectionId: a.sectionId }))
    )
      sections.add(a.sectionId);
    if (a.batchId && (await canTeachGroup(db, context, { batchId: a.batchId })))
      batches.add(a.batchId);
  }
  const pl = schema.enrollmentPlacements;
  const eba = schema.enrollmentBatchAssignments;
  const [a, b] = await Promise.all([
    sections.size
      ? db
          .select({ id: pl.enrollmentId })
          .from(pl)
          .where(
            and(
              eq(pl.tenantId, context.tenantId),
              inArray(pl.sectionId, [...sections]),
              isNull(pl.endedAt),
            ),
          )
      : Promise.resolve([]),
    batches.size
      ? db
          .select({ id: eba.enrollmentId })
          .from(eba)
          .where(
            and(
              eq(eba.tenantId, context.tenantId),
              inArray(eba.batchId, [...batches]),
              isNull(eba.endedAt),
            ),
          )
      : Promise.resolve([]),
  ]);
  return [...new Set([...a, ...b].map((r) => r.id))];
}

async function mayReview(
  db: Database,
  context: AccessContext,
  flag: { enrollmentId: string; branchId: string },
): Promise<boolean> {
  if (!can(context, "early_warning.review")) return false;
  if (!canAccessBranch(context, flag.branchId)) return false;
  if (can(context, "homework.review")) return true;
  return (await taughtEnrollments(db, context)).includes(flag.enrollmentId);
}

export type FlagView = {
  id: string;
  studentId: string;
  studentName: string;
  kind: EarlyWarningKind;
  evidence: EarlyWarningEvidence;
  raisedOn: string;
  status: EarlyWarningStatus;
  reviewNote: string | null;
  reviewedAt: Date | null;
};

const statusFilter = z.enum(["open", "reviewed", "all"]).catch("open");

/** Flags the person may review, newest first. Audited (the list shows children's names and attendance). */
export async function listFlags(
  db: Database,
  context: AccessContext,
  filter: { status?: string } = {},
): Promise<FlagView[] | null> {
  if (!can(context, "early_warning.review")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, EARLY_WARNING_FLAG)))
    return null;
  const status = statusFilter.parse(filter.status);
  const reviewer = can(context, "homework.review");
  const taught = reviewer ? null : await taughtEnrollments(db, context);
  if (taught && taught.length === 0) return [];
  const st = schema.students;
  const rows = await db
    .select({
      id: ewf.id,
      studentId: ewf.studentId,
      studentName: st.fullName,
      enrollmentId: ewf.enrollmentId,
      branchId: ewf.branchId,
      kind: ewf.kind,
      evidence: ewf.evidence,
      raisedOn: ewf.raisedOn,
      status: ewf.status,
      reviewNote: ewf.reviewNote,
      reviewedAt: ewf.reviewedAt,
    })
    .from(ewf)
    .innerJoin(st, and(eq(st.tenantId, ewf.tenantId), eq(st.id, ewf.studentId)))
    .where(
      and(
        eq(ewf.tenantId, context.tenantId),
        status === "open"
          ? eq(ewf.status, "open")
          : status === "reviewed"
            ? sql`${ewf.status} <> 'open'`
            : undefined,
        taught ? inArray(ewf.enrollmentId, taught) : undefined,
      ),
    )
    .orderBy(desc(ewf.raisedOn), desc(ewf.createdAt))
    .limit(300);
  const visible = rows.filter((r) => canAccessBranch(context, r.branchId));
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "early_warning.listed",
    resourceType: "early_warning_flag",
    resourceId: context.tenantId,
    newValues: { status, shown: visible.length },
    requestId: context.requestId ?? null,
  });
  return visible.map(({ enrollmentId: _e, branchId: _b, ...r }) => {
    void _e;
    void _b;
    return r;
  });
}

export async function getFlag(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<FlagView | null> {
  if (!idSchema.safeParse(id).success) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, EARLY_WARNING_FLAG)))
    return null;
  const st = schema.students;
  const [row] = await db
    .select({
      id: ewf.id,
      studentId: ewf.studentId,
      studentName: st.fullName,
      enrollmentId: ewf.enrollmentId,
      branchId: ewf.branchId,
      kind: ewf.kind,
      evidence: ewf.evidence,
      raisedOn: ewf.raisedOn,
      status: ewf.status,
      reviewNote: ewf.reviewNote,
      reviewedAt: ewf.reviewedAt,
    })
    .from(ewf)
    .innerJoin(st, and(eq(st.tenantId, ewf.tenantId), eq(st.id, ewf.studentId)))
    .where(and(eq(ewf.tenantId, context.tenantId), eq(ewf.id, id)));
  if (!row || !(await mayReview(db, context, row))) return null;
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "early_warning.viewed",
    resourceType: "early_warning_flag",
    resourceId: id,
    newValues: {},
    requestId: context.requestId ?? null,
  });
  const { enrollmentId: _e, branchId: _b, ...view } = row;
  void _e;
  void _b;
  return view;
}

export const reviewSchema = z
  .object({
    outcome: z.enum(
      ["action_taken", "no_action", "dismissed"],
      "Choose what happened.",
    ),
    note: z.string().trim().max(500, "At most 500 characters.").default(""),
  })
  .refine((d) => d.outcome === "dismissed" || d.note.length > 0, {
    message: "Write what was done, or why nothing is needed.",
    path: ["note"],
  });

/** A person records what was done. Closing is final; a later flag needs new evidence. */
export async function reviewFlag(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof reviewSchema>,
): Promise<void> {
  const d = reviewSchema.parse(input);
  if (!idSchema.safeParse(id).success)
    throw new EarlyWarningError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, EARLY_WARNING_FLAG);
  const [row] = await db
    .select({
      enrollmentId: ewf.enrollmentId,
      branchId: ewf.branchId,
      status: ewf.status,
    })
    .from(ewf)
    .where(and(eq(ewf.tenantId, context.tenantId), eq(ewf.id, id)));
  if (!row || !(await mayReview(db, context, row)))
    throw new EarlyWarningError("Not found.", "not_found");
  if (row.status !== "open")
    throw new EarlyWarningError("Already reviewed.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(ewf)
      .set({
        status: d.outcome,
        reviewNote: d.note || null,
        reviewedAt: new Date(),
        reviewedByUserId: context.userId,
      })
      .where(and(eq(ewf.tenantId, context.tenantId), eq(ewf.id, id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "early_warning.reviewed",
      resourceType: "early_warning_flag",
      resourceId: id,
      newValues: { outcome: d.outcome },
      requestId: context.requestId ?? null,
    });
  });
}

export { EARLY_WARNING_KINDS };
