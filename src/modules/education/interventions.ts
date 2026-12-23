import {
  and,
  desc,
  eq,
  inArray,
  sql,
  TransactionRollbackError,
} from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { EvidenceKind, EvidenceResult } from "@/lib/db/schema/insights";
import type {
  HomeTipLanguage,
  InterventionAction,
  InterventionStatus,
} from "@/lib/db/schema/interventions";
import {
  INTERVENTION_ACTIONS,
  HOME_TIP_LANGUAGES,
} from "@/lib/db/schema/interventions";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff";
import { shiftDay } from "@/modules/attendance";
import { timetableGroupKey, type TimetableGroup } from "@/modules/timetable";
import { loadConcept } from "./curriculum";
import {
  getStudentConcepts,
  insightRoster,
  loadInsightScope,
  type InsightScope,
} from "./insights";

/**
 * Interventions (Phase 64, ADR-0069): what a teacher did about a concept for a class or batch, a small group or one
 * child, and a follow-up that looks at the evidence recorded after it. Every correction keeps the earlier version
 * (database trigger). A follow-up not recorded by its date is overdue: it is counted in the Command Centre and the
 * background job raises a task for the teacher who planned it.
 *
 * Who: `interventions.manage` together with the Phase 63 scope (`insights.read`, and a class or batch the person
 * teaches in the concept's subject, or any in their branches with `syllabus.manage`). Behind `education.interventions`.
 * Staff only: nothing here is shown to a student or a parent.
 */
export class InterventionNotFoundError extends Error {
  constructor() {
    super("That was not found, or it is not yours to see.");
    this.name = "InterventionNotFoundError";
  }
}
export class InterventionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InterventionInputError";
  }
}
export class InterventionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InterventionStateError";
  }
}

const ir = schema.interventionRecords;
const is = schema.interventionStudents;
const iv = schema.interventionVersions;
const ev = schema.assessmentEvidence;
const lr = schema.learningRecommendations;
const ht = schema.homeTips;
const idSchema = z.uuid();
const FLAG = "education.interventions" as const;
const day = z.iso.date("Choose a date.");

async function audit(
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceType: string,
  id: string,
  values: Record<string, unknown> = {},
) {
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType,
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });
}

const text = (max: number, message: string) =>
  z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .max(max, message)
        .refine((v) => !/[<>]/.test(v), "Leave out the characters < and >."),
    );

function parse<T extends z.ZodType>(schemaOf: T, input: unknown): z.output<T> {
  const parsed = schemaOf.safeParse(input);
  if (!parsed.success)
    throw new InterventionInputError(
      parsed.error.issues[0]?.message ?? "Check the form.",
    );
  return parsed.data;
}

const groupOf = (row: {
  sectionId: string | null;
  batchId: string | null;
}): TimetableGroup =>
  row.sectionId ? { sectionId: row.sectionId } : { batchId: row.batchId! };

async function writableScope(
  db: DbExecutor,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<InsightScope> {
  assertCan(context, "interventions.manage");
  const scope = await loadInsightScope(db, context, groupKey, conceptId);
  if (!scope) throw new InterventionNotFoundError();
  return scope;
}

// ====================================================================
// Planning and correcting
// ====================================================================

export const interventionSchema = z.object({
  groupKey: z.string(),
  conceptId: z.string(),
  action: z.enum(INTERVENTION_ACTIONS, "Choose what you will do."),
  plan: text(500, "Keep the plan under 500 characters.").pipe(
    z.string().min(1, "Write what you will do."),
  ),
  plannedOn: day,
  followUpOn: z.union([day, z.literal("")]).default(""),
  enrollmentIds: z.array(z.string()).max(60).default([]),
  recommendationId: z.string().default(""),
});
export type InterventionInput = z.input<typeof interventionSchema>;

function checkDates(today: string, plannedOn: string, followUpOn: string) {
  if (plannedOn < shiftDay(today, -30) || plannedOn > shiftDay(today, 90))
    throw new InterventionInputError(
      "Plan it within the last 30 days or the next 90.",
    );
  if (followUpOn && followUpOn < plannedOn)
    throw new InterventionInputError(
      "The follow-up cannot be before the plan.",
    );
  if (followUpOn && followUpOn > shiftDay(plannedOn, 120))
    throw new InterventionInputError("Follow up within 120 days of the plan.");
}

/**
 * Plans an intervention for a class or batch (no children chosen), a small group or one child. A linked next step must
 * be one a teacher accepted for the same concept and class (also checked by the database); its child is used when no
 * child is chosen.
 */
export async function createIntervention(
  db: Database,
  context: AccessContext,
  input: InterventionInput,
): Promise<{ id: string }> {
  assertCan(context, "interventions.manage");
  await assertFeature(db, context.tenantId, FLAG);
  const data = parse(interventionSchema, input);
  return db.transaction(async (tx) => {
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      data.conceptId,
    );
    const today = await institutionToday(tx, context.tenantId);
    checkDates(today, data.plannedOn, data.followUpOn);
    let enrollmentIds = [...new Set(data.enrollmentIds)];
    let recommendationId: string | null = null;
    if (data.recommendationId) {
      if (!idSchema.safeParse(data.recommendationId).success)
        throw new InterventionNotFoundError();
      const [rec] = await tx
        .select({
          id: lr.id,
          status: lr.status,
          conceptId: lr.conceptId,
          sectionId: lr.sectionId,
          batchId: lr.batchId,
          enrollmentId: lr.enrollmentId,
        })
        .from(lr)
        .where(
          and(
            eq(lr.tenantId, context.tenantId),
            eq(lr.id, data.recommendationId),
          ),
        );
      if (
        !rec ||
        rec.conceptId !== scope.concept.id ||
        timetableGroupKey(groupOf(rec)) !== scope.groupKey
      )
        throw new InterventionNotFoundError();
      if (rec.status !== "accepted" && rec.status !== "edited")
        throw new InterventionStateError(
          "Only a next step a teacher accepted can be linked.",
        );
      recommendationId = rec.id;
      if (!enrollmentIds.length && rec.enrollmentId)
        enrollmentIds = [rec.enrollmentId];
    }
    const roster = await insightRoster(
      tx,
      context.tenantId,
      scope.group,
      scope.branchProgramId,
    );
    const byId = new Map(roster.map((r) => [r.enrollmentId, r]));
    const children = enrollmentIds.map((id) => byId.get(id));
    if (children.some((c) => !c)) throw new InterventionNotFoundError();
    const [row] = await tx
      .insert(ir)
      .values({
        tenantId: context.tenantId,
        conceptId: scope.concept.id,
        ...(("sectionId" in scope.group
          ? { sectionId: scope.group.sectionId, batchId: null }
          : { sectionId: null, batchId: scope.group.batchId }) as {
          sectionId: string | null;
          batchId: string | null;
        }),
        branchId: scope.branchId,
        action: data.action,
        plan: data.plan,
        plannedOn: data.plannedOn,
        followUpOn: data.followUpOn || null,
        recommendationId,
        createdByUserId: context.userId,
        updatedByUserId: context.userId,
      })
      .returning({ id: ir.id });
    if (children.length)
      await tx.insert(is).values(
        children.map((c) => ({
          tenantId: context.tenantId,
          interventionId: row!.id,
          enrollmentId: c!.enrollmentId,
          studentId: c!.studentId,
        })),
      );
    await audit(tx, context, "intervention.planned", "intervention", row!.id, {
      action: data.action,
      concept: scope.concept.id,
      group: scope.groupKey,
      children: children.length,
      recommendation: recommendationId,
    });
    return { id: row!.id };
  });
}

type InterventionRow = typeof ir.$inferSelect;

async function editable(
  db: DbExecutor,
  context: AccessContext,
  id: string,
): Promise<{ row: InterventionRow; scope: InsightScope }> {
  assertCan(context, "interventions.manage");
  if (!idSchema.safeParse(id).success) throw new InterventionNotFoundError();
  const [row] = await db
    .select()
    .from(ir)
    .where(and(eq(ir.tenantId, context.tenantId), eq(ir.id, id)))
    .for("update");
  if (!row) throw new InterventionNotFoundError();
  const scope = await loadInsightScope(
    db,
    context,
    timetableGroupKey(groupOf(row)),
    row.conceptId,
  );
  if (!scope) throw new InterventionNotFoundError();
  return { row, scope };
}

export const correctionSchema = z.object({
  action: z.enum(INTERVENTION_ACTIONS, "Choose what you will do."),
  plan: text(500, "Keep the plan under 500 characters.").pipe(
    z.string().min(1, "Write what you will do."),
  ),
  plannedOn: day,
  followUpOn: z.union([day, z.literal("")]).default(""),
  outcomeNote: text(600, "Keep the outcome under 600 characters.").default(""),
  reason: text(300, "Keep the reason under 300 characters.").pipe(
    z.string().min(1, "Say why you are changing it."),
  ),
});

/** Corrects an intervention; the earlier version is kept by the database. A reason is required. */
export async function correctIntervention(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof correctionSchema>,
): Promise<void> {
  await assertFeature(db, context.tenantId, FLAG);
  const data = parse(correctionSchema, input);
  await db.transaction(async (tx) => {
    const { row } = await editable(tx, context, id);
    if (row.status === "cancelled")
      throw new InterventionStateError(
        "A cancelled intervention stays as it was.",
      );
    const today = await institutionToday(tx, context.tenantId);
    checkDates(
      data.plannedOn < row.plannedOn ? data.plannedOn : row.plannedOn,
      data.plannedOn,
      data.followUpOn,
    );
    if (data.plannedOn > shiftDay(today, 90))
      throw new InterventionInputError("Plan it within the next 90 days.");
    if (row.doneOn && row.doneOn < data.plannedOn)
      throw new InterventionInputError(
        "It was done before that date; keep the plan on or before the day it was done.",
      );
    if (row.status !== "done" && data.outcomeNote)
      throw new InterventionStateError(
        "Write the outcome when you mark it done.",
      );
    await tx
      .update(ir)
      .set({
        action: data.action,
        plan: data.plan,
        plannedOn: data.plannedOn,
        followUpOn: data.followUpOn || null,
        outcomeNote: row.status === "done" ? data.outcomeNote || null : null,
        version: row.version + 1,
        changeReason: data.reason,
        updatedByUserId: context.userId,
      })
      .where(eq(ir.id, row.id));
    await audit(tx, context, "intervention.corrected", "intervention", row.id, {
      version: row.version + 1,
      reason: data.reason,
    });
  });
}

export const doneSchema = z.object({
  doneOn: day,
  outcomeNote: text(600, "Keep the outcome under 600 characters.").default(""),
  followUpOn: z.union([day, z.literal("")]).default(""),
});

/** Marks a planned intervention done, with what happened and (optionally) when to follow it up. */
export async function completeIntervention(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof doneSchema>,
): Promise<void> {
  await assertFeature(db, context.tenantId, FLAG);
  const data = parse(doneSchema, input);
  await db.transaction(async (tx) => {
    const { row } = await editable(tx, context, id);
    if (row.status !== "planned")
      throw new InterventionStateError(
        "Only a planned intervention can be marked done.",
      );
    const today = await institutionToday(tx, context.tenantId);
    if (data.doneOn < row.plannedOn || data.doneOn > today)
      throw new InterventionInputError(
        "The day it was done is between the planned day and today.",
      );
    const followUpOn = data.followUpOn || row.followUpOn;
    if (followUpOn && followUpOn < data.doneOn)
      throw new InterventionInputError(
        "The follow-up cannot be before the day it was done.",
      );
    await tx
      .update(ir)
      .set({
        status: "done",
        doneOn: data.doneOn,
        outcomeNote: data.outcomeNote || null,
        followUpOn,
        version: row.version + 1,
        changeReason: null,
        updatedByUserId: context.userId,
      })
      .where(eq(ir.id, row.id));
    await audit(tx, context, "intervention.done", "intervention", row.id, {
      doneOn: data.doneOn,
      followUpOn,
    });
  });
}

/** Cancels a planned intervention, with a reason. It is kept. */
export async function cancelIntervention(
  db: Database,
  context: AccessContext,
  id: string,
  reasonInput: string,
): Promise<void> {
  await assertFeature(db, context.tenantId, FLAG);
  const reason = parse(
    text(300, "Keep the reason under 300 characters.").pipe(
      z.string().min(1, "Say why it is cancelled."),
    ),
    reasonInput,
  );
  await db.transaction(async (tx) => {
    const { row } = await editable(tx, context, id);
    if (row.status !== "planned")
      throw new InterventionStateError(
        "Only a planned intervention can be cancelled.",
      );
    await tx
      .update(ir)
      .set({
        status: "cancelled",
        version: row.version + 1,
        changeReason: reason,
        updatedByUserId: context.userId,
      })
      .where(eq(ir.id, row.id));
    await closeTask(
      tx,
      context.tenantId,
      row.taskId,
      "Intervention cancelled.",
    );
    await audit(tx, context, "intervention.cancelled", "intervention", row.id, {
      reason,
    });
  });
}

// ====================================================================
// Follow-up: what the evidence since says
// ====================================================================

/** Children the intervention was for; the class or batch roster today when none was chosen. */
async function targetEnrollments(
  db: DbExecutor,
  row: InterventionRow,
  scope: InsightScope,
): Promise<{ enrollmentId: string; fullName: string }[]> {
  const chosen = await db
    .select({
      enrollmentId: is.enrollmentId,
      fullName: schema.students.fullName,
    })
    .from(is)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, is.tenantId),
        eq(schema.students.id, is.studentId),
      ),
    )
    .where(and(eq(is.tenantId, row.tenantId), eq(is.interventionId, row.id)))
    .orderBy(schema.students.fullName);
  if (chosen.length) return chosen;
  return insightRoster(db, row.tenantId, scope.group, scope.branchProgramId);
}

export type FollowUpEvidence = {
  id: string;
  enrollmentId: string;
  childName: string;
  type: EvidenceKind;
  result: EvidenceResult;
  recordedAt: Date;
};

/** Evidence on the concept for these children recorded on or after the day the intervention was done. */
async function evidenceSince(
  db: DbExecutor,
  row: InterventionRow,
  targets: { enrollmentId: string; fullName: string }[],
): Promise<FollowUpEvidence[]> {
  if (!row.doneOn || !targets.length) return [];
  const names = new Map(targets.map((t) => [t.enrollmentId, t.fullName]));
  const tz = await db.execute<{ timezone: string }>(
    sql`select coalesce((select timezone from tenant_settings where tenant_id = ${row.tenantId}), 'UTC') as timezone`,
  );
  const timezone = tz.rows[0]?.timezone ?? "UTC";
  const rows = await db
    .select({
      id: ev.id,
      enrollmentId: ev.enrollmentId,
      type: ev.evidenceType,
      result: ev.result,
      recordedAt: ev.recordedAt,
    })
    .from(ev)
    .where(
      and(
        eq(ev.tenantId, row.tenantId),
        eq(ev.conceptId, row.conceptId),
        inArray(ev.enrollmentId, [...names.keys()]),
        sql`${ev.withdrawnAt} is null`,
        sql`(${ev.recordedAt} at time zone ${timezone})::date >= ${row.doneOn}::date`,
      ),
    )
    .orderBy(desc(ev.recordedAt), ev.id)
    .limit(50);
  return rows.map((r) => ({ ...r, childName: names.get(r.enrollmentId)! }));
}

export const followUpSchema = z.object({
  note: text(600, "Keep the follow-up under 600 characters.").pipe(
    z.string().min(1, "Write what you found."),
  ),
});

/**
 * Records the follow-up of a done intervention: the teacher's words, linked to the evidence recorded since it was done
 * (at most 50 pieces). Closes the overdue task, if one was raised.
 */
export async function recordFollowUp(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof followUpSchema>,
): Promise<{ evidence: number }> {
  await assertFeature(db, context.tenantId, FLAG);
  const data = parse(followUpSchema, input);
  return db.transaction(async (tx) => {
    const { row, scope } = await editable(tx, context, id);
    if (row.status !== "done")
      throw new InterventionStateError("Follow up after it is done.");
    if (row.followUpDoneAt)
      throw new InterventionStateError("The follow-up is already recorded.");
    const evidence = await evidenceSince(
      tx,
      row,
      await targetEnrollments(tx, row, scope),
    );
    await tx
      .update(ir)
      .set({
        followUpDoneAt: new Date(),
        followUpNote: data.note,
        followUpEvidenceIds: evidence.map((e) => e.id),
        version: row.version + 1,
        changeReason: null,
        updatedByUserId: context.userId,
      })
      .where(eq(ir.id, row.id));
    await closeTask(tx, context.tenantId, row.taskId, "Follow-up recorded.");
    await audit(
      tx,
      context,
      "intervention.followed_up",
      "intervention",
      row.id,
      {
        evidence: evidence.length,
      },
    );
    return { evidence: evidence.length };
  });
}

async function closeTask(
  db: DbExecutor,
  tenantId: string,
  taskId: string | null,
  note: string,
) {
  if (!taskId) return;
  await db.execute(sql`
    update tasks set status = 'closed', completed_at = now(), closed_at = now(), completion_note = ${note}
    where tenant_id = ${tenantId} and id = ${taskId} and status in ('open', 'in_progress')`);
}

// ====================================================================
// Reading
// ====================================================================

export type InterventionListRow = {
  id: string;
  conceptId: string;
  conceptTitle: string;
  subjectName: string;
  groupKey: string;
  groupLabel: string;
  action: InterventionAction;
  status: InterventionStatus;
  plannedOn: string;
  doneOn: string | null;
  followUpOn: string | null;
  followUpDone: boolean;
  overdue: boolean;
  children: number;
  mine: boolean;
};

async function scopeCache(db: DbExecutor, context: AccessContext) {
  const cache = new Map<string, InsightScope | null>();
  return async (groupKey: string, conceptId: string) => {
    const key = `${groupKey}|${conceptId}`;
    if (!cache.has(key))
      cache.set(key, await loadInsightScope(db, context, groupKey, conceptId));
    return cache.get(key)!;
  };
}

/** Interventions in the classes and batches this person may use; overdue follow-ups first, then newest. */
export async function listInterventions(
  db: Database,
  context: AccessContext,
  filter: { status?: "open" | "all"; enrollmentId?: string } = {},
): Promise<InterventionListRow[]> {
  assertCan(context, "interventions.manage");
  await assertFeature(db, context.tenantId, FLAG);
  const today = await institutionToday(db, context.tenantId);
  const onlyChild =
    filter.enrollmentId && idSchema.safeParse(filter.enrollmentId).success
      ? filter.enrollmentId
      : null;
  const rows = await db
    .select({
      id: ir.id,
      conceptId: ir.conceptId,
      conceptTitle: schema.concepts.title,
      subjectName: schema.subjects.name,
      sectionId: ir.sectionId,
      batchId: ir.batchId,
      branchId: ir.branchId,
      action: ir.action,
      status: ir.status,
      plannedOn: ir.plannedOn,
      doneOn: ir.doneOn,
      followUpOn: ir.followUpOn,
      followUpDoneAt: ir.followUpDoneAt,
      createdBy: ir.createdByUserId,
      children: sql<number>`(select count(*)::int from intervention_students s where s.tenant_id = ${ir.tenantId} and s.intervention_id = ${ir.id})`,
    })
    .from(ir)
    .innerJoin(
      schema.concepts,
      and(
        eq(schema.concepts.tenantId, ir.tenantId),
        eq(schema.concepts.id, ir.conceptId),
      ),
    )
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, schema.concepts.tenantId),
        eq(schema.subjects.id, schema.concepts.subjectId),
      ),
    )
    .where(
      and(
        eq(ir.tenantId, context.tenantId),
        filter.status === "all"
          ? undefined
          : sql`(${ir.status} = 'planned' or (${ir.status} = 'done' and ${ir.followUpDoneAt} is null and ${ir.followUpOn} is not null))`,
        onlyChild
          ? sql`exists (select 1 from intervention_students s where s.tenant_id = ${ir.tenantId} and s.intervention_id = ${ir.id} and s.enrollment_id = ${onlyChild}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(ir.plannedOn), desc(ir.createdAt))
    .limit(300);
  const scopeOf = await scopeCache(db, context);
  const out: InterventionListRow[] = [];
  for (const r of rows) {
    if (!canAccessBranch(context, r.branchId)) continue;
    const scope = await scopeOf(timetableGroupKey(groupOf(r)), r.conceptId);
    if (!scope) continue;
    const overdue =
      r.status === "done" &&
      !r.followUpDoneAt &&
      r.followUpOn !== null &&
      r.followUpOn < today;
    out.push({
      id: r.id,
      conceptId: r.conceptId,
      conceptTitle: r.conceptTitle,
      subjectName: r.subjectName,
      groupKey: scope.groupKey,
      groupLabel: scope.groupLabel,
      action: r.action,
      status: r.status,
      plannedOn: r.plannedOn,
      doneOn: r.doneOn,
      followUpOn: r.followUpOn,
      followUpDone: r.followUpDoneAt !== null,
      overdue,
      children: Number(r.children),
      mine: r.createdBy === context.userId,
    });
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue));
}

export type InterventionDetail = {
  id: string;
  scope: InsightScope;
  action: InterventionAction;
  plan: string;
  status: InterventionStatus;
  plannedOn: string;
  doneOn: string | null;
  outcomeNote: string | null;
  followUpOn: string | null;
  followUpDoneAt: Date | null;
  followUpNote: string | null;
  overdue: boolean;
  version: number;
  changeReason: string | null;
  createdByName: string;
  updatedByName: string;
  updatedAt: Date;
  recommendation: { id: string; text: string } | null;
  children: { enrollmentId: string; fullName: string }[];
  wholeGroup: boolean;
  taskId: string | null;
  /** Linked at the follow-up, or (before it) recorded since the intervention was done. */
  evidence: FollowUpEvidence[];
  versions: {
    version: number;
    replacedAt: Date;
    replacedByName: string;
    plan: string;
    action: string;
    status: string;
    plannedOn: string;
    reason: string | null;
  }[];
};

export async function getIntervention(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<InterventionDetail | null> {
  assertCan(context, "interventions.manage");
  await assertFeature(db, context.tenantId, FLAG);
  if (!idSchema.safeParse(id).success) return null;
  const [row] = await db
    .select()
    .from(ir)
    .where(and(eq(ir.tenantId, context.tenantId), eq(ir.id, id)));
  if (!row) return null;
  const scope = await loadInsightScope(
    db,
    context,
    timetableGroupKey(groupOf(row)),
    row.conceptId,
  );
  if (!scope) return null;
  const u = schema.users;
  const people = await db
    .select({ id: u.id, name: u.name })
    .from(u)
    .where(inArray(u.id, [row.createdByUserId, row.updatedByUserId]));
  const nameOf = (userId: string) =>
    people.find((p) => p.id === userId)?.name ?? "";
  const chosen = await db
    .select({
      enrollmentId: is.enrollmentId,
      fullName: schema.students.fullName,
    })
    .from(is)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, is.tenantId),
        eq(schema.students.id, is.studentId),
      ),
    )
    .where(and(eq(is.tenantId, row.tenantId), eq(is.interventionId, row.id)))
    .orderBy(schema.students.fullName);
  const targets = chosen.length
    ? chosen
    : await insightRoster(db, row.tenantId, scope.group, scope.branchProgramId);
  let evidence: FollowUpEvidence[];
  if (row.followUpDoneAt) {
    const names = new Map(targets.map((t) => [t.enrollmentId, t.fullName]));
    const linked = row.followUpEvidenceIds.length
      ? await db
          .select({
            id: ev.id,
            enrollmentId: ev.enrollmentId,
            type: ev.evidenceType,
            result: ev.result,
            recordedAt: ev.recordedAt,
          })
          .from(ev)
          .where(
            and(
              eq(ev.tenantId, row.tenantId),
              inArray(ev.id, row.followUpEvidenceIds),
            ),
          )
          .orderBy(desc(ev.recordedAt))
      : [];
    evidence = linked.map((e) => ({
      ...e,
      childName: names.get(e.enrollmentId) ?? "",
    }));
  } else {
    evidence = await evidenceSince(db, row, targets);
  }
  const [rec] = row.recommendationId
    ? await db
        .select({
          id: lr.id,
          finalText: lr.finalText,
          suggestedText: lr.suggestedText,
        })
        .from(lr)
        .where(
          and(eq(lr.tenantId, row.tenantId), eq(lr.id, row.recommendationId)),
        )
    : [];
  const versions = await db
    .select({
      version: iv.version,
      replacedAt: iv.replacedAt,
      replacedByName: u.name,
      snapshot: iv.snapshot,
    })
    .from(iv)
    .innerJoin(u, eq(u.id, iv.replacedByUserId))
    .where(and(eq(iv.tenantId, row.tenantId), eq(iv.interventionId, row.id)))
    .orderBy(desc(iv.version));
  const today = await institutionToday(db, context.tenantId);
  return {
    id: row.id,
    scope,
    action: row.action,
    plan: row.plan,
    status: row.status,
    plannedOn: row.plannedOn,
    doneOn: row.doneOn,
    outcomeNote: row.outcomeNote,
    followUpOn: row.followUpOn,
    followUpDoneAt: row.followUpDoneAt,
    followUpNote: row.followUpNote,
    overdue:
      row.status === "done" &&
      !row.followUpDoneAt &&
      row.followUpOn !== null &&
      row.followUpOn < today,
    version: row.version,
    changeReason: row.changeReason,
    createdByName: nameOf(row.createdByUserId),
    updatedByName: nameOf(row.updatedByUserId),
    updatedAt: row.updatedAt,
    recommendation: rec
      ? { id: rec.id, text: rec.finalText ?? rec.suggestedText }
      : null,
    children: chosen,
    wholeGroup: chosen.length === 0,
    taskId: row.taskId,
    evidence,
    versions: versions.map((v) => {
      const s = v.snapshot as Record<string, unknown>;
      return {
        version: v.version,
        replacedAt: v.replacedAt,
        replacedByName: v.replacedByName,
        plan: String(s.plan ?? ""),
        action: String(s.action ?? ""),
        status: String(s.status ?? ""),
        plannedOn: String(s.planned_on ?? ""),
        reason: (s.change_reason as string | null) ?? null,
      };
    }),
  };
}

/** Accepted next steps and the roster for the "plan an intervention" form of one class and concept. */
export async function interventionFormChoices(
  db: Database,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<{
  scope: InsightScope;
  children: { enrollmentId: string; fullName: string }[];
  steps: { id: string; text: string; childName: string | null }[];
} | null> {
  if (!can(context, "interventions.manage")) return null;
  await assertFeature(db, context.tenantId, FLAG);
  const scope = await loadInsightScope(db, context, groupKey, conceptId);
  if (!scope) return null;
  const children = await insightRoster(
    db,
    context.tenantId,
    scope.group,
    scope.branchProgramId,
  );
  const names = new Map(children.map((c) => [c.enrollmentId, c.fullName]));
  const steps = await db
    .select({
      id: lr.id,
      finalText: lr.finalText,
      suggestedText: lr.suggestedText,
      enrollmentId: lr.enrollmentId,
    })
    .from(lr)
    .where(
      and(
        eq(lr.tenantId, context.tenantId),
        eq(lr.conceptId, scope.concept.id),
        "sectionId" in scope.group
          ? eq(lr.sectionId, scope.group.sectionId)
          : eq(lr.batchId, scope.group.batchId),
        inArray(lr.status, ["accepted", "edited"]),
      ),
    )
    .orderBy(desc(lr.reviewedAt))
    .limit(30);
  return {
    scope,
    children,
    steps: steps.map((s) => ({
      id: s.id,
      text: s.finalText ?? s.suggestedText,
      childName: s.enrollmentId ? (names.get(s.enrollmentId) ?? null) : null,
    })),
  };
}

// ====================================================================
// Overdue follow-ups: Command Centre and tasks
// ====================================================================

/** Overdue follow-ups this person can act on (their own, or all in their branches with syllabus management). */
export async function countOverdueFollowUps(
  db: Database,
  context: AccessContext,
): Promise<number | null> {
  if (!can(context, "interventions.manage")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return null;
  const today = await institutionToday(db, context.tenantId);
  const rows = await db
    .select({ branchId: ir.branchId, createdBy: ir.createdByUserId })
    .from(ir)
    .where(
      and(
        eq(ir.tenantId, context.tenantId),
        eq(ir.status, "done"),
        sql`${ir.followUpDoneAt} is null and ${ir.followUpOn} < ${today}::date`,
      ),
    );
  const all = can(context, "syllabus.manage");
  return rows.filter(
    (r) =>
      canAccessBranch(context, r.branchId) &&
      (all || r.createdBy === context.userId),
  ).length;
}

/**
 * Background job: for each overdue follow-up without a task, raise one task (Phase 27 engine) for the teacher who
 * planned the intervention, due on the follow-up day, about the child when there is exactly one. The task is closed
 * when the follow-up is recorded. A planner with no active membership gets no task (still counted on the Command
 * Centre). Returns the number of tasks raised.
 */
export async function raiseOverdueFollowUpTasks(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const due = await db.execute<{
    id: string;
    tenant_id: string;
    branch_id: string;
    follow_up_on: string;
    created_by_user_id: string;
    version: number;
    concept_title: string;
    group_label: string;
    membership_id: string | null;
    only_student: string | null;
  }>(sql`
    select r.id, r.tenant_id, r.branch_id, r.follow_up_on::text, r.created_by_user_id, r.version,
      k.title as concept_title,
      coalesce(c.name || ' ' || sec.name, b.name, '') as group_label,
      (select m.id from tenant_memberships m
        where m.tenant_id = r.tenant_id and m.user_id = r.created_by_user_id and m.status = 'active' limit 1) as membership_id,
      (select case when count(*) = 1 then min(s.student_id::text)::uuid end from intervention_students s
        where s.tenant_id = r.tenant_id and s.intervention_id = r.id) as only_student
    from intervention_records r
    join institute_feature_flags f on f.tenant_id = r.tenant_id and f.key = 'education.interventions' and f.enabled
    join concepts k on k.tenant_id = r.tenant_id and k.id = r.concept_id
    left join tenant_settings ts on ts.tenant_id = r.tenant_id
    left join school_sections sec on sec.tenant_id = r.tenant_id and sec.id = r.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = r.tenant_id and b.id = r.batch_id
    where r.status = 'done' and r.follow_up_done_at is null and r.task_id is null
      and r.follow_up_on < (${now.toISOString()}::timestamptz at time zone coalesce(ts.timezone, 'UTC'))::date
    order by r.tenant_id, r.follow_up_on
    limit 500`);
  let raised = 0;
  for (const r of due.rows) {
    if (!r.membership_id) continue;
    await db
      .transaction(async (tx) => {
        const title = `Follow up: ${r.concept_title} (${r.group_label})`.slice(
          0,
          200,
        );
        const [task] = await tx
          .insert(schema.tasks)
          .values({
            tenantId: r.tenant_id,
            branchId: r.branch_id,
            title,
            description:
              "The follow-up of an intervention is overdue. Open Interventions, look at the evidence since, and record the follow-up; this task closes itself.",
            resourceType: r.only_student ? "student" : null,
            resourceId: r.only_student,
            assigneeMembershipId: r.membership_id!,
            dueOn: r.follow_up_on,
            createdByUserId: r.created_by_user_id,
          })
          .returning({ id: schema.tasks.id });
        const updated = await tx
          .update(ir)
          .set({
            taskId: task!.id,
            version: r.version + 1,
            changeReason: "Follow-up overdue: a task was raised.",
            updatedByUserId: r.created_by_user_id,
          })
          .where(
            and(
              eq(ir.tenantId, r.tenant_id),
              eq(ir.id, r.id),
              eq(ir.version, r.version),
              sql`${ir.taskId} is null`,
            ),
          )
          .returning({ id: ir.id });
        if (!updated.length) {
          tx.rollback();
          return;
        }
        await writeAuditLog(tx, {
          tenantId: r.tenant_id,
          actorUserId: null,
          source: "script",
          action: "intervention.follow_up_task_raised",
          resourceType: "intervention",
          resourceId: r.id,
          newValues: { task: task!.id },
          requestId: null,
        });
        raised += 1;
      })
      .catch((error: unknown) => {
        // Another run linked a task first: nothing raised here.
        if (error instanceof TransactionRollbackError) return;
        throw error;
      });
  }
  return raised;
}

// ====================================================================
// "How to help at home" tips (for the weekly parent note)
// ====================================================================

async function mayWriteTips(
  db: DbExecutor,
  context: AccessContext,
  concept: { subjectId: string; branchId: string },
): Promise<boolean> {
  if (!can(context, "interventions.manage")) return false;
  if (!canAccessBranch(context, concept.branchId)) return false;
  if (can(context, "syllabus.manage")) return true;
  const today = await institutionToday(db, context.tenantId);
  const result = await db.execute<{ ok: boolean }>(sql`
    select exists (
      select 1 from teacher_assignments a
      join staff s on s.tenant_id = a.tenant_id and s.id = a.staff_id
      where a.tenant_id = ${context.tenantId} and s.membership_id = ${context.membershipId}::uuid
        and s.archived_at is null
        and a.kind = 'subject_teacher' and a.subject_id = ${concept.subjectId}::uuid
        and a.starts_on <= ${today}::date and (a.ends_on is null or a.ends_on >= ${today}::date)
    ) as ok`);
  return Boolean(result.rows[0]?.ok);
}

export type HomeTipView = {
  conceptId: string;
  conceptTitle: string;
  subjectName: string;
  tips: Record<HomeTipLanguage, string>;
};

export async function getHomeTips(
  db: Database,
  context: AccessContext,
  conceptId: string,
): Promise<HomeTipView | null> {
  await assertFeature(db, context.tenantId, FLAG);
  const concept = await loadConcept(db, context.tenantId, conceptId);
  if (!concept || !(await mayWriteTips(db, context, concept))) return null;
  const rows = await db
    .select({ language: ht.language, tip: ht.tip })
    .from(ht)
    .where(
      and(eq(ht.tenantId, context.tenantId), eq(ht.conceptId, concept.id)),
    );
  const tips = { en: "", hi: "" } as Record<HomeTipLanguage, string>;
  for (const r of rows) tips[r.language] = r.tip;
  return {
    conceptId: concept.id,
    conceptTitle: concept.title,
    subjectName: concept.subjectName,
    tips,
  };
}

export const homeTipSchema = z.object({
  conceptId: z.string(),
  language: z.enum(HOME_TIP_LANGUAGES),
  tip: text(300, "Keep the tip under 300 characters."),
});

/**
 * Writes (or with an empty text, removes) the "how to help at home" tip for a concept in one language. Only teachers of
 * the subject, or syllabus managers of the branch. The weekly note copies it when it is made; it never shows marks.
 */
export async function saveHomeTip(
  db: Database,
  context: AccessContext,
  input: z.input<typeof homeTipSchema>,
): Promise<void> {
  assertCan(context, "interventions.manage");
  await assertFeature(db, context.tenantId, FLAG);
  const data = parse(homeTipSchema, input);
  if (/\b\d{1,3}\s*(%|\/\s*\d+|marks?|rank)\b/i.test(data.tip))
    throw new InterventionInputError(
      "Leave marks, scores and ranks out of the tip.",
    );
  await db.transaction(async (tx) => {
    const concept = await loadConcept(tx, context.tenantId, data.conceptId);
    if (!concept || !(await mayWriteTips(tx, context, concept)))
      throw new InterventionNotFoundError();
    if (!data.tip) {
      await tx
        .delete(ht)
        .where(
          and(
            eq(ht.tenantId, context.tenantId),
            eq(ht.conceptId, concept.id),
            eq(ht.language, data.language),
          ),
        );
    } else {
      await tx
        .insert(ht)
        .values({
          tenantId: context.tenantId,
          conceptId: concept.id,
          language: data.language,
          tip: data.tip,
          writtenByUserId: context.userId,
        })
        .onConflictDoUpdate({
          target: [ht.tenantId, ht.conceptId, ht.language],
          set: { tip: data.tip, writtenByUserId: context.userId },
        });
    }
    await audit(tx, context, "home_tip.saved", "concept", concept.id, {
      language: data.language,
      removed: !data.tip,
    });
  });
}

// ====================================================================
// Talking points for a parent–teacher meeting (staff only)
// ====================================================================

export type TalkingPoints = {
  bookingId: string;
  studentName: string;
  dayTitle: string;
  heldOn: string;
  /** Concepts the evidence says the child may need help with, with the basis. */
  needsHelp: {
    concept: string;
    subject: string;
    basis: Record<EvidenceResult, number>;
  }[];
  /** Concepts the child shows understanding of: start with these. */
  strengths: { concept: string; subject: string }[];
  steps: { concept: string; text: string }[];
  interventions: {
    concept: string;
    action: InterventionAction;
    status: InterventionStatus;
    outcome: string | null;
    followUp: string | null;
  }[];
  observations: { observedOn: string; note: string }[];
  /** True when no class or subject of the child is one this person may see insights for. */
  nothingVisible: boolean;
};

/**
 * Evidence-based talking points for one booked meeting: only for the teacher sitting in it or a meeting manager of the
 * branch, and only the concepts of classes and subjects they may see insights for. Never shown to the family.
 */
export async function meetingTalkingPoints(
  db: Database,
  context: AccessContext,
  bookingId: string,
): Promise<TalkingPoints | null> {
  assertCan(context, "interventions.manage");
  await assertFeature(db, context.tenantId, FLAG);
  if (!idSchema.safeParse(bookingId).success) return null;
  const found = await db.execute<{
    booking_id: string;
    student_id: string;
    student_name: string;
    day_title: string;
    held_on: string;
    branch_id: string;
    sitting_member: string | null;
  }>(sql`
    select bk.id as booking_id, bk.student_id, s.full_name as student_name, d.title as day_title,
      d.held_on::text, d.branch_id, st.membership_id as sitting_member
    from ptm_bookings bk
    join ptm_sittings si on si.tenant_id = bk.tenant_id and si.id = bk.sitting_id
    join ptm_days d on d.tenant_id = si.tenant_id and d.id = si.day_id
    join staff st on st.tenant_id = si.tenant_id and st.id = si.staff_id
    join students s on s.tenant_id = bk.tenant_id and s.id = bk.student_id
    where bk.tenant_id = ${context.tenantId} and bk.id = ${bookingId}::uuid`);
  const b = found.rows[0];
  if (!b || !canAccessBranch(context, b.branch_id)) return null;
  const sitting = b.sitting_member === context.membershipId;
  if (!sitting && !can(context, "ptm.manage")) return null;
  const enrollments = await db
    .select({ id: schema.studentEnrollments.id })
    .from(schema.studentEnrollments)
    .where(
      and(
        eq(schema.studentEnrollments.tenantId, context.tenantId),
        eq(schema.studentEnrollments.studentId, b.student_id),
        eq(schema.studentEnrollments.status, "active"),
      ),
    );
  const points: TalkingPoints = {
    bookingId: b.booking_id,
    studentName: b.student_name,
    dayTitle: b.day_title,
    heldOn: b.held_on,
    needsHelp: [],
    strengths: [],
    steps: [],
    interventions: [],
    observations: [],
    nothingVisible: true,
  };
  const visibleConcepts = new Set<string>();
  for (const e of enrollments) {
    const view = await getStudentConcepts(db, context, e.id);
    if (!view) continue;
    points.nothingVisible = false;
    for (const c of view.concepts) {
      visibleConcepts.add(c.conceptId);
      if (c.judgement.state === "may_need_help")
        points.needsHelp.push({
          concept: c.conceptTitle,
          subject: c.subjectName,
          basis: {
            understood: c.judgement.basis.filter(
              (x) => x.result === "understood",
            ).length,
            partly: c.judgement.basis.filter((x) => x.result === "partly")
              .length,
            not_yet: c.judgement.basis.filter((x) => x.result === "not_yet")
              .length,
          },
        });
      else if (c.judgement.state === "understood")
        points.strengths.push({
          concept: c.conceptTitle,
          subject: c.subjectName,
        });
    }
    points.observations.push(
      ...view.observations
        .slice(0, 5)
        .map((o) => ({ observedOn: o.observedOn, note: o.note })),
    );
    const steps = await db
      .select({
        conceptId: lr.conceptId,
        concept: schema.concepts.title,
        finalText: lr.finalText,
        suggestedText: lr.suggestedText,
      })
      .from(lr)
      .innerJoin(
        schema.concepts,
        and(
          eq(schema.concepts.tenantId, lr.tenantId),
          eq(schema.concepts.id, lr.conceptId),
        ),
      )
      .where(
        and(
          eq(lr.tenantId, context.tenantId),
          eq(lr.enrollmentId, e.id),
          inArray(lr.status, ["accepted", "edited"]),
        ),
      )
      .orderBy(desc(lr.reviewedAt))
      .limit(10);
    points.steps.push(
      ...steps
        .filter((s) => visibleConcepts.has(s.conceptId))
        .map((s) => ({
          concept: s.concept,
          text: s.finalText ?? s.suggestedText,
        })),
    );
    const done = await db
      .select({
        conceptId: ir.conceptId,
        concept: schema.concepts.title,
        action: ir.action,
        status: ir.status,
        outcome: ir.outcomeNote,
        followUp: ir.followUpNote,
      })
      .from(ir)
      .innerJoin(
        is,
        and(eq(is.tenantId, ir.tenantId), eq(is.interventionId, ir.id)),
      )
      .innerJoin(
        schema.concepts,
        and(
          eq(schema.concepts.tenantId, ir.tenantId),
          eq(schema.concepts.id, ir.conceptId),
        ),
      )
      .where(
        and(
          eq(ir.tenantId, context.tenantId),
          eq(is.enrollmentId, e.id),
          sql`${ir.status} <> 'cancelled'`,
        ),
      )
      .orderBy(desc(ir.plannedOn))
      .limit(10);
    points.interventions.push(
      ...done
        .filter((d) => visibleConcepts.has(d.conceptId))
        .map((d) => ({
          concept: d.concept,
          action: d.action,
          status: d.status,
          outcome: d.outcome,
          followUp: d.followUp,
        })),
    );
  }
  points.strengths = points.strengths.slice(0, 5);
  await audit(
    db,
    context,
    "ptm.talking_points_viewed",
    "ptm_booking",
    b.booking_id,
  );
  return points;
}

/** Bookings on a meeting day this person may open talking points for (for links on the day page). */
export async function talkingPointsAvailable(
  db: Database,
  context: AccessContext,
): Promise<boolean> {
  return (
    can(context, "interventions.manage") &&
    can(context, "insights.read") &&
    (await isFeatureEnabled(db, context.tenantId, FLAG))
  );
}
