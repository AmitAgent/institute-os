import { compareClassNames } from "@/lib/text";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  IMPACT_DESIGNS,
  IMPACT_MEASURES,
  type ImpactArm,
  type ImpactAudience,
  type ImpactCohort,
  type ImpactDesign,
  type ImpactMeasure,
  type ImpactPhase,
  type ImpactStatus,
} from "@/lib/db/schema/impact";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { canTeachGroup, institutionToday } from "@/modules/staff";
import { shiftDay } from "@/modules/attendance";
import { parseTimetableGroupKey, timetableGroupKey } from "@/modules/timetable";
import {
  daysIn,
  FEEDBACK_QUESTIONS,
  MEASURE_INFO,
  perWeek,
  share,
  summariseFeedback,
  type Computed,
} from "./impact-rules";

/**
 * The impact validation pilot (Phase 65, ADR-0070). Owner only (`impact.manage`), behind `education.impact`.
 *
 * An evaluation names its question, design (before and after, or pilot against comparison groups), the classes and
 * batches it covers, its measures and its two windows. They are fixed when it starts; after that the cohort and
 * measures change only with a reason (logged by the database). Numbers come only from recorded data: the system works
 * out the computed measures from its own records, and the owner enters the others from a dated record (the Phase 58
 * baseline sheet, an office log), naming it. Feedback forms are anonymous and summarised only in groups of at least
 * MIN_GROUP (impact-rules). The report must say what did not improve and the limits of the comparison; its numbers are a copy
 * taken when it is made, and exporting it is audited.
 */
export class ImpactNotFoundError extends Error {
  constructor() {
    super("That was not found.");
    this.name = "ImpactNotFoundError";
  }
}
export class ImpactInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImpactInputError";
  }
}
export class ImpactStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImpactStateError";
  }
}

const ie = schema.impactEvaluations;
const im = schema.impactMeasurements;
const ff = schema.impactFeedbackForms;
const fr = schema.impactFeedbackResponses;
const rp = schema.impactReports;
const pi = schema.improvementPlanItems;
const idSchema = z.uuid();
export const IMPACT_FLAG = "education.impact" as const;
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
    .transform((v) => v.trim().replace(/[ \t]+/g, " "))
    .pipe(
      z
        .string()
        .max(max, message)
        .refine((v) => !/[<>]/.test(v), "Leave out the characters < and >."),
    );

function parse<T extends z.ZodType>(schemaOf: T, input: unknown): z.output<T> {
  const parsed = schemaOf.safeParse(input);
  if (!parsed.success)
    throw new ImpactInputError(
      parsed.error.issues[0]?.message ?? "Check the form.",
    );
  return parsed.data;
}

async function owner(db: Database, context: AccessContext) {
  assertCan(context, "impact.manage");
  await assertFeature(db, context.tenantId, IMPACT_FLAG);
}

// ====================================================================
// Evaluations
// ====================================================================

export const evaluationSchema = z.object({
  title: text(120, "Keep the title under 120 characters.").pipe(
    z.string().min(1, "Give the evaluation a title."),
  ),
  question: text(500, "Keep the question under 500 characters.").pipe(
    z.string().min(1, "Write the question it answers."),
  ),
  design: z.enum(IMPACT_DESIGNS, "Choose a design."),
  groups: z
    .array(z.string())
    .min(1, "Choose at least one class or batch.")
    .max(50),
  comparison: z.array(z.string()).max(50).default([]),
  measures: z
    .array(z.enum(IMPACT_MEASURES))
    .min(1, "Choose at least one measure.")
    .max(16),
  baselineFrom: day,
  baselineTo: day,
  followUpFrom: day,
  followUpTo: day,
});
export type EvaluationInput = z.input<typeof evaluationSchema>;

/** Checks the groups exist in this institute and puts them in a stable order. */
async function cleanCohort(
  db: DbExecutor,
  tenantId: string,
  design: ImpactDesign,
  groups: string[],
  comparison: string[],
): Promise<ImpactCohort> {
  const check = async (keys: string[]) => {
    const out: string[] = [];
    for (const key of [...new Set(keys)]) {
      const group = parseTimetableGroupKey(key);
      if (!group || !(await loadAttendanceGroup(db, tenantId, group)))
        throw new ImpactInputError("A class or batch was not found.");
      out.push(timetableGroupKey(group));
    }
    return out.sort();
  };
  const cohort = {
    groups: await check(groups),
    comparison: design === "comparison" ? await check(comparison) : [],
  };
  if (design === "comparison" && cohort.comparison.length === 0)
    throw new ImpactInputError(
      "A comparison design needs at least one comparison class or batch.",
    );
  if (cohort.groups.some((g) => cohort.comparison.includes(g)))
    throw new ImpactInputError(
      "A class cannot be both in the pilot and in the comparison.",
    );
  return cohort;
}

function checkWindows(d: z.output<typeof evaluationSchema>) {
  if (d.baselineFrom > d.baselineTo || d.followUpFrom > d.followUpTo)
    throw new ImpactInputError("Each window must end on or after it starts.");
  if (d.design === "before_after" && d.baselineTo >= d.followUpFrom)
    throw new ImpactInputError(
      "In a before-and-after design the follow-up starts after the baseline ends.",
    );
  if (
    daysIn(d.baselineFrom, d.baselineTo) > 366 ||
    daysIn(d.followUpFrom, d.followUpTo) > 366
  )
    throw new ImpactInputError("Keep each window to a year or less.");
}

export async function createEvaluation(
  db: Database,
  context: AccessContext,
  input: EvaluationInput,
): Promise<{ id: string }> {
  await owner(db, context);
  const d = parse(evaluationSchema, input);
  checkWindows(d);
  return db.transaction(async (tx) => {
    const cohort = await cleanCohort(
      tx,
      context.tenantId,
      d.design,
      d.groups,
      d.comparison,
    );
    const [row] = await tx
      .insert(ie)
      .values({
        tenantId: context.tenantId,
        title: d.title,
        question: d.question,
        design: d.design,
        cohort,
        measures: [...new Set(d.measures)],
        baselineFrom: d.baselineFrom,
        baselineTo: d.baselineTo,
        followUpFrom: d.followUpFrom,
        followUpTo: d.followUpTo,
        createdByUserId: context.userId,
        updatedByUserId: context.userId,
      })
      .returning({ id: ie.id });
    await audit(
      tx,
      context,
      "impact_evaluation.created",
      "impact_evaluation",
      row!.id,
      {
        design: d.design,
        groups: cohort.groups.length,
        comparison: cohort.comparison.length,
        measures: d.measures,
      },
    );
    return { id: row!.id };
  });
}

async function lockedEvaluation(tx: DbExecutor, tenantId: string, id: string) {
  if (!idSchema.safeParse(id).success) throw new ImpactNotFoundError();
  const [row] = await tx
    .select()
    .from(ie)
    .where(and(eq(ie.tenantId, tenantId), eq(ie.id, id)))
    .for("update");
  if (!row) throw new ImpactNotFoundError();
  return row;
}

/** Edits a draft freely. After the start only the cohort and measures may change, and only with a reason. */
export async function updateEvaluation(
  db: Database,
  context: AccessContext,
  id: string,
  input: EvaluationInput & { reason?: string },
): Promise<void> {
  await owner(db, context);
  const d = parse(evaluationSchema, input);
  const reason = parse(
    text(300, "Keep the reason under 300 characters."),
    input.reason ?? "",
  );
  await db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status === "reported")
      throw new ImpactStateError("A reported evaluation does not change.");
    const cohort = await cleanCohort(
      tx,
      context.tenantId,
      row.status === "draft" ? d.design : row.design,
      d.groups,
      d.comparison,
    );
    const measures = [...new Set(d.measures)];
    if (row.status === "draft") {
      checkWindows(d);
      await tx
        .update(ie)
        .set({
          title: d.title,
          question: d.question,
          design: d.design,
          cohort,
          measures,
          baselineFrom: d.baselineFrom,
          baselineTo: d.baselineTo,
          followUpFrom: d.followUpFrom,
          followUpTo: d.followUpTo,
          updatedByUserId: context.userId,
        })
        .where(eq(ie.id, row.id));
    } else {
      const changed =
        JSON.stringify(cohort) !== JSON.stringify(row.cohort) ||
        JSON.stringify([...measures].sort()) !==
          JSON.stringify([...row.measures].sort());
      if (changed && !reason)
        throw new ImpactStateError(
          "After the start, say why the classes or measures change.",
        );
      await tx
        .update(ie)
        .set({
          title: d.title,
          question: d.question,
          cohort,
          measures,
          changeReason: changed ? reason : null,
          updatedByUserId: context.userId,
        })
        .where(eq(ie.id, row.id));
    }
    await audit(
      tx,
      context,
      "impact_evaluation.updated",
      "impact_evaluation",
      row.id,
      {
        status: row.status,
        reason: reason || null,
      },
    );
  });
}

/** Starts the evaluation: from now its design and windows are fixed. */
export async function startEvaluation(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  await owner(db, context);
  await db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status !== "draft")
      throw new ImpactStateError("It has already started.");
    await tx
      .update(ie)
      .set({
        status: "running",
        startedAt: new Date(),
        updatedByUserId: context.userId,
      })
      .where(eq(ie.id, row.id));
    await audit(
      tx,
      context,
      "impact_evaluation.started",
      "impact_evaluation",
      row.id,
    );
  });
}

export type EvaluationSummary = {
  id: string;
  title: string;
  design: ImpactDesign;
  status: ImpactStatus;
  followUpTo: string;
  measurements: number;
};

export async function listEvaluations(
  db: Database,
  context: AccessContext,
): Promise<EvaluationSummary[]> {
  await owner(db, context);
  return db
    .select({
      id: ie.id,
      title: ie.title,
      design: ie.design,
      status: ie.status,
      followUpTo: ie.followUpTo,
      measurements: sql<number>`(select count(*)::int from impact_measurements m where m.tenant_id = ${ie.tenantId} and m.evaluation_id = ${ie.id} and m.superseded_at is null)`,
    })
    .from(ie)
    .where(eq(ie.tenantId, context.tenantId))
    .orderBy(desc(ie.createdAt));
}

export type MeasurementView = {
  measure: ImpactMeasure;
  phase: ImpactPhase;
  arm: ImpactArm;
  value: number | null;
  sampleSize: number | null;
  missingReason: string | null;
  source: string;
  recordedAt: Date;
  recordedByName: string;
};

export type EvaluationDetail = {
  id: string;
  title: string;
  question: string;
  design: ImpactDesign;
  status: ImpactStatus;
  cohort: ImpactCohort;
  groupLabels: Record<string, string>;
  measures: ImpactMeasure[];
  baselineFrom: string;
  baselineTo: string;
  followUpFrom: string;
  followUpTo: string;
  startedAt: Date | null;
  changes: { changedAt: Date; reason: string; byName: string }[];
  measurements: MeasurementView[];
  forms: {
    id: string;
    audience: ImpactAudience;
    phase: ImpactPhase;
    status: string;
    responses: number;
  }[];
  reportId: string | null;
};

export async function getEvaluation(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<EvaluationDetail | null> {
  await owner(db, context);
  if (!idSchema.safeParse(id).success) return null;
  const [row] = await db
    .select()
    .from(ie)
    .where(and(eq(ie.tenantId, context.tenantId), eq(ie.id, id)));
  if (!row) return null;
  const u = schema.users;
  const measurements = await db
    .select({
      measure: im.measure,
      phase: im.phase,
      arm: im.arm,
      value: im.value,
      sampleSize: im.sampleSize,
      missingReason: im.missingReason,
      source: im.source,
      recordedAt: im.recordedAt,
      recordedByName: u.name,
    })
    .from(im)
    .innerJoin(u, eq(u.id, im.recordedByUserId))
    .where(
      and(
        eq(im.tenantId, context.tenantId),
        eq(im.evaluationId, row.id),
        isNull(im.supersededAt),
      ),
    )
    .orderBy(asc(im.measure), asc(im.phase), asc(im.arm));
  const changes = await db
    .select({
      changedAt: schema.impactEvaluationChanges.changedAt,
      reason: schema.impactEvaluationChanges.reason,
      byName: u.name,
    })
    .from(schema.impactEvaluationChanges)
    .innerJoin(u, eq(u.id, schema.impactEvaluationChanges.changedByUserId))
    .where(
      and(
        eq(schema.impactEvaluationChanges.tenantId, context.tenantId),
        eq(schema.impactEvaluationChanges.evaluationId, row.id),
      ),
    )
    .orderBy(desc(schema.impactEvaluationChanges.changedAt));
  const forms = await db
    .select({
      id: ff.id,
      audience: ff.audience,
      phase: ff.phase,
      status: ff.status,
      responses: sql<number>`(select count(*)::int from impact_feedback_responses r where r.tenant_id = ${ff.tenantId} and r.form_id = ${ff.id})`,
    })
    .from(ff)
    .where(and(eq(ff.tenantId, context.tenantId), eq(ff.evaluationId, row.id)))
    .orderBy(asc(ff.phase), asc(ff.audience));
  const [report] = await db
    .select({ id: rp.id })
    .from(rp)
    .where(and(eq(rp.tenantId, context.tenantId), eq(rp.evaluationId, row.id)));
  const groupLabels: Record<string, string> = {};
  for (const key of [...row.cohort.groups, ...row.cohort.comparison]) {
    const group = parseTimetableGroupKey(key);
    const info = group
      ? await loadAttendanceGroup(db, context.tenantId, group)
      : null;
    groupLabels[key] = info?.label ?? key;
  }
  return {
    id: row.id,
    title: row.title,
    question: row.question,
    design: row.design,
    status: row.status,
    cohort: row.cohort,
    groupLabels,
    measures: row.measures,
    baselineFrom: row.baselineFrom,
    baselineTo: row.baselineTo,
    followUpFrom: row.followUpFrom,
    followUpTo: row.followUpTo,
    startedAt: row.startedAt,
    changes,
    measurements: measurements.map((m) => ({
      ...m,
      value: m.value === null ? null : Number(m.value),
    })),
    forms: forms.map((f) => ({ ...f, responses: Number(f.responses) })),
    reportId: report?.id ?? null,
  };
}

/** Classes and batches of the institute, to choose a cohort from. */
export async function cohortChoices(
  db: Database,
  context: AccessContext,
): Promise<{ key: string; label: string }[]> {
  await owner(db, context);
  const rows = await db.execute<{ key: string; label: string }>(sql`
    select 'section:' || sec.id as key, c.name || ' ' || sec.name as label
    from school_sections sec join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    where sec.tenant_id = ${context.tenantId} and sec.archived_at is null
    union all
    select 'batch:' || b.id, b.name from coaching_batches b
    where b.tenant_id = ${context.tenantId} and b.archived_at is null`);
  return rows.rows.sort((a, b) => compareClassNames(a.label, b.label));
}

// ====================================================================
// Measurements
// ====================================================================

/** Enrollments ever placed in these groups (the cohort is the classes, so a child who moved still counts). */
const cohortEnrollments = (tenantId: string, keys: string[]) => {
  const sections = keys
    .map(parseTimetableGroupKey)
    .flatMap((g) => (g && "sectionId" in g ? [g.sectionId] : []));
  const batches = keys
    .map(parseTimetableGroupKey)
    .flatMap((g) => (g && "batchId" in g ? [g.batchId] : []));
  const list = (ids: string[]) =>
    ids.length
      ? sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )
      : sql`null::uuid`;
  return sql`(
    select p.enrollment_id from enrollment_placements p where p.tenant_id = ${tenantId} and p.section_id in (${list(sections)})
    union
    select b.enrollment_id from enrollment_batch_assignments b where b.tenant_id = ${tenantId} and b.batch_id in (${list(batches)})
  )`;
};

const groupFilter = (keys: string[]) => {
  const sections = keys
    .map(parseTimetableGroupKey)
    .flatMap((g) => (g && "sectionId" in g ? [g.sectionId] : []));
  const batches = keys
    .map(parseTimetableGroupKey)
    .flatMap((g) => (g && "batchId" in g ? [g.batchId] : []));
  const list = (ids: string[]) =>
    ids.length
      ? sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )
      : sql`null::uuid`;
  return sql`(r.section_id in (${list(sections)}) or r.batch_id in (${list(batches)}))`;
};

/**
 * Works out one computed measure for one arm and window, from the institute's own records only. Returns null for a
 * measure that is entered, not computed.
 */
export async function computeMeasure(
  db: DbExecutor,
  tenantId: string,
  evaluationId: string,
  measure: ImpactMeasure,
  phase: ImpactPhase,
  groups: string[],
  window: { from: string; to: string },
): Promise<Computed | null> {
  if (!MEASURE_INFO[measure].computed) return null;
  const tz = sql`coalesce((select timezone from tenant_settings where tenant_id = ${tenantId}), 'UTC')`;
  const inWindow = (column: ReturnType<typeof sql>) =>
    sql`(${column} at time zone ${tz})::date between ${window.from}::date and ${window.to}::date`;
  const days = daysIn(window.from, window.to);
  if (
    measure === "check_understood_share" ||
    measure === "retention_understood_share"
  ) {
    const types =
      measure === "check_understood_share"
        ? sql`('explanation_check', 'application_check')`
        : sql`('delayed_retention')`;
    const r = await db.execute<{ total: number; understood: number }>(sql`
      select count(*)::int as total, count(*) filter (where e.result = 'understood')::int as understood
      from assessment_evidence e
      where e.tenant_id = ${tenantId} and e.withdrawn_at is null and e.evidence_type in ${types}
        and e.enrollment_id in ${cohortEnrollments(tenantId, groups)}
        and ${inWindow(sql`e.recorded_at`)}`);
    return share(r.rows[0]!.understood, r.rows[0]!.total);
  }
  if (measure === "lesson_records_per_week") {
    const r = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from lesson_records r
      where r.tenant_id = ${tenantId} and r.status <> 'draft' and ${groupFilter(groups)}
        and r.taught_on between ${window.from}::date and ${window.to}::date`);
    return perWeek(r.rows[0]!.n, days);
  }
  if (measure === "parent_requests_per_week") {
    const r = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from family_requests q
      where q.tenant_id = ${tenantId}
        and q.student_id in (select e.student_id from student_enrollments e where e.tenant_id = ${tenantId} and e.id in ${cohortEnrollments(tenantId, groups)})
        and ${inWindow(sql`q.created_at`)}`);
    return perWeek(r.rows[0]!.n, days);
  }
  if (measure === "support_improved_share") {
    // Phase 73: accepted or edited support steps whose outcome was checked in the window, and how many improved.
    const r = await db.execute<{ total: number; improved: number }>(sql`
      select count(*)::int as total, count(*) filter (where s.outcome = 'improved')::int as improved
      from support_suggestions s
      where s.tenant_id = ${tenantId} and s.outcome is not null
        and s.enrollment_id in ${cohortEnrollments(tenantId, groups)}
        and ${inWindow(sql`s.outcome_checked_at`)}`);
    return share(r.rows[0]!.improved, r.rows[0]!.total);
  }
  if (measure === "parent_update_delivered_share") {
    // Phase 73: parent updates queued in the window for the cohort's children, and how many were delivered or read.
    const r = await db.execute<{ total: number; delivered: number }>(sql`
      select count(*)::int as total,
        count(*) filter (where exists (select 1 from notification_deliveries d where d.tenant_id = c.tenant_id
          and d.job_id = c.job_id and d.guardian_id = c.guardian_id and d.status in ('delivered', 'read')))::int as delivered
      from parent_communication_records c
      where c.tenant_id = ${tenantId} and c.status = 'queued'
        and c.student_id in (select e.student_id from student_enrollments e where e.tenant_id = ${tenantId} and e.id in ${cohortEnrollments(tenantId, groups)})
        and ${inWindow(sql`c.created_at`)}`);
    return share(r.rows[0]!.delivered, r.rows[0]!.total);
  }
  // teacher_concept_confidence: the first teacher question, from this phase's teacher form, small groups hidden.
  const rows = await db
    .select({
      groupKey: fr.groupKey,
      answers: fr.answers,
      comment: sql<string | null>`null`,
    })
    .from(fr)
    .innerJoin(ff, and(eq(ff.tenantId, fr.tenantId), eq(ff.id, fr.formId)))
    .where(
      and(
        eq(fr.tenantId, tenantId),
        eq(ff.evaluationId, evaluationId),
        eq(ff.audience, "teacher"),
        eq(ff.phase, phase),
      ),
    );
  if (!rows.length)
    return { value: null, sampleSize: 0, missingReason: "no_data" };
  const summary = summariseFeedback(rows, FEEDBACK_QUESTIONS.teacher.length);
  return summary.overall
    ? {
        value: summary.overall.means[0]!,
        sampleSize: summary.overall.responses,
      }
    : { value: null, sampleSize: rows.length, missingReason: "too_few" };
}

async function writeMeasurement(
  tx: DbExecutor,
  context: AccessContext,
  evaluationId: string,
  measure: ImpactMeasure,
  phase: ImpactPhase,
  arm: ImpactArm,
  computed: Computed,
  source: string,
) {
  await tx
    .update(im)
    .set({ supersededAt: new Date() })
    .where(
      and(
        eq(im.tenantId, context.tenantId),
        eq(im.evaluationId, evaluationId),
        eq(im.measure, measure),
        eq(im.phase, phase),
        eq(im.arm, arm),
        isNull(im.supersededAt),
      ),
    );
  await tx.insert(im).values({
    tenantId: context.tenantId,
    evaluationId,
    measure,
    phase,
    arm,
    value: computed.value === null ? null : String(computed.value),
    sampleSize: computed.sampleSize,
    missingReason: computed.value === null ? computed.missingReason : null,
    source,
    recordedByUserId: context.userId,
  });
}

/**
 * Works out every computed measure of the evaluation for one phase (both arms in a comparison design) from the
 * institute's records, superseding earlier numbers for the same slots. The follow-up only once its window has begun.
 */
export async function computeMeasurements(
  db: Database,
  context: AccessContext,
  id: string,
  phase: ImpactPhase,
): Promise<{ recorded: number }> {
  await owner(db, context);
  return db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status !== "running")
      throw new ImpactStateError("Start the evaluation first.");
    const today = await institutionToday(tx, context.tenantId);
    const window =
      phase === "baseline"
        ? { from: row.baselineFrom, to: row.baselineTo }
        : { from: row.followUpFrom, to: row.followUpTo };
    if (window.from > today)
      throw new ImpactStateError("That window has not begun yet.");
    const upTo = {
      from: window.from,
      to: window.to < today ? window.to : today,
    };
    let recorded = 0;
    const arms: [ImpactArm, string[]][] =
      row.design === "comparison"
        ? [
            ["pilot", row.cohort.groups],
            ["comparison", row.cohort.comparison],
          ]
        : [["pilot", row.cohort.groups]];
    for (const measure of row.measures)
      for (const [arm, groups] of arms) {
        if (measure === "teacher_concept_confidence" && arm === "comparison")
          continue;
        const computed = await computeMeasure(
          tx,
          context.tenantId,
          row.id,
          measure,
          phase,
          groups,
          upTo,
        );
        if (!computed) continue;
        await writeMeasurement(
          tx,
          context,
          row.id,
          measure,
          phase,
          arm,
          computed,
          `computed:${measure}`,
        );
        recorded += 1;
      }
    await audit(
      tx,
      context,
      "impact_measurements.computed",
      "impact_evaluation",
      row.id,
      {
        phase,
        recorded,
        window: upTo,
      },
    );
    return { recorded };
  });
}

export const enteredSchema = z.object({
  measure: z.enum(IMPACT_MEASURES),
  phase: z.enum(["baseline", "follow_up"]),
  arm: z.enum(["pilot", "comparison"]).default("pilot"),
  value: z.coerce
    .number("Enter a number.")
    .min(0, "Enter a number of 0 or more.")
    .max(100000, "That number is too large."),
  sampleSize: z
    .union([z.coerce.number().int().min(0), z.literal("")])
    .default(""),
  source: text(280, "Keep the source under 280 characters.").pipe(
    z.string().min(5, "Name the dated record this number comes from."),
  ),
});

/** Enters a number for a measure that the system cannot work out, naming the dated record it comes from. */
export async function enterMeasurement(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof enteredSchema>,
): Promise<void> {
  await owner(db, context);
  const d = parse(enteredSchema, input);
  if (MEASURE_INFO[d.measure].computed)
    throw new ImpactInputError(
      "This measure is worked out from the records; it cannot be typed in.",
    );
  await db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status !== "running")
      throw new ImpactStateError("Start the evaluation first.");
    if (!row.measures.includes(d.measure))
      throw new ImpactInputError(
        "That measure is not part of this evaluation.",
      );
    if (d.arm === "comparison" && row.design !== "comparison")
      throw new ImpactInputError("This evaluation has no comparison groups.");
    await writeMeasurement(
      tx,
      context,
      row.id,
      d.measure,
      d.phase,
      d.arm,
      {
        value: d.value,
        sampleSize:
          d.sampleSize === "" ? (null as unknown as number) : d.sampleSize,
      },
      `entered: ${d.source}`,
    );
    await audit(
      tx,
      context,
      "impact_measurement.entered",
      "impact_evaluation",
      row.id,
      {
        measure: d.measure,
        phase: d.phase,
        arm: d.arm,
      },
    );
  });
}

// ====================================================================
// Feedback forms (anonymous)
// ====================================================================

export async function openFeedbackForm(
  db: Database,
  context: AccessContext,
  id: string,
  input: { audience: ImpactAudience; phase: ImpactPhase },
): Promise<{ id: string }> {
  await owner(db, context);
  const d = parse(
    z.object({
      audience: z.enum(["teacher", "student"]),
      phase: z.enum(["baseline", "follow_up"]),
    }),
    input,
  );
  return db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status !== "running")
      throw new ImpactStateError("Start the evaluation first.");
    const [form] = await tx
      .insert(ff)
      .values({
        tenantId: context.tenantId,
        evaluationId: row.id,
        audience: d.audience,
        phase: d.phase,
        createdByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: ff.id });
    if (!form) throw new ImpactStateError("That form already exists.");
    await audit(
      tx,
      context,
      "impact_form.opened",
      "impact_evaluation",
      row.id,
      d,
    );
    return { id: form.id };
  });
}

export async function closeFeedbackForm(
  db: Database,
  context: AccessContext,
  formId: string,
): Promise<void> {
  await owner(db, context);
  if (!idSchema.safeParse(formId).success) throw new ImpactNotFoundError();
  await db.transaction(async (tx) => {
    const closed = await tx
      .update(ff)
      .set({ status: "closed", closedAt: new Date() })
      .where(
        and(
          eq(ff.tenantId, context.tenantId),
          eq(ff.id, formId),
          eq(ff.status, "open"),
        ),
      )
      .returning({ id: ff.id, evaluationId: ff.evaluationId });
    if (!closed.length) throw new ImpactStateError("The form is not open.");
    await audit(
      tx,
      context,
      "impact_form.closed",
      "impact_evaluation",
      closed[0]!.evaluationId,
      {
        form: formId,
      },
    );
  });
}

type OpenForm = {
  id: string;
  audience: ImpactAudience;
  phase: ImpactPhase;
  evaluationTitle: string;
  groups: string[];
};

async function openForm(
  db: DbExecutor,
  tenantId: string,
  formId: string,
  audience: ImpactAudience,
): Promise<OpenForm | null> {
  if (!idSchema.safeParse(formId).success) return null;
  const [row] = await db
    .select({
      id: ff.id,
      audience: ff.audience,
      phase: ff.phase,
      status: ff.status,
      evaluationTitle: ie.title,
      evaluationStatus: ie.status,
      cohort: ie.cohort,
    })
    .from(ff)
    .innerJoin(
      ie,
      and(eq(ie.tenantId, ff.tenantId), eq(ie.id, ff.evaluationId)),
    )
    .where(and(eq(ff.tenantId, tenantId), eq(ff.id, formId)));
  if (
    !row ||
    row.audience !== audience ||
    row.status !== "open" ||
    row.evaluationStatus !== "running"
  )
    return null;
  return {
    id: row.id,
    audience: row.audience,
    phase: row.phase,
    evaluationTitle: row.evaluationTitle,
    groups: [...row.cohort.groups, ...row.cohort.comparison],
  };
}

const respondentKey = (formId: string, membershipId: string) =>
  createHash("sha256").update(`impact:${formId}:${membershipId}`).digest("hex");

/** The group a teacher answers for: the branch of the first cohort class or batch they teach. Null if none. */
async function teacherGroup(
  db: Database,
  context: AccessContext,
  groups: string[],
): Promise<string | null> {
  for (const key of groups) {
    const group = parseTimetableGroupKey(key);
    if (!group) continue;
    if (!(await canTeachGroup(db, context, group))) continue;
    const info = await loadAttendanceGroup(db, context.tenantId, group);
    if (info) return `branch:${info.branchId}`;
  }
  return null;
}

/** The group a student answers for: their current class or batch in the cohort. Null if none. */
async function studentGroup(
  db: DbExecutor,
  context: AccessContext,
  groups: string[],
): Promise<string | null> {
  const mine = await db.execute<{ key: string }>(sql`
    select 'section:' || p.section_id as key
    from students s
    join student_enrollments e on e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
    join enrollment_placements p on p.tenant_id = e.tenant_id and p.enrollment_id = e.id and p.ended_at is null
    where s.tenant_id = ${context.tenantId} and s.membership_id = ${context.membershipId}::uuid
    union
    select 'batch:' || b.batch_id
    from students s
    join student_enrollments e on e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
    join enrollment_batch_assignments b on b.tenant_id = e.tenant_id and b.enrollment_id = e.id and b.ended_at is null
    where s.tenant_id = ${context.tenantId} and s.membership_id = ${context.membershipId}::uuid`);
  return mine.rows.map((r) => r.key).find((k) => groups.includes(k)) ?? null;
}

export type FeedbackFormView = {
  id: string;
  audience: ImpactAudience;
  evaluationTitle: string;
  questions: readonly string[];
  answered: boolean;
};

/** A form this person may answer: a teacher of a cohort class (`impact.respond`), or a student in one. */
export async function feedbackFormFor(
  db: Database,
  context: AccessContext,
  formId: string,
  audience: ImpactAudience,
): Promise<FeedbackFormView | null> {
  if (!(await isFeatureEnabled(db, context.tenantId, IMPACT_FLAG))) return null;
  if (
    audience === "teacher"
      ? !can(context, "impact.respond")
      : !can(context, "portal.student.access")
  )
    return null;
  const form = await openForm(db, context.tenantId, formId, audience);
  if (!form) return null;
  const group =
    audience === "teacher"
      ? await teacherGroup(db, context, form.groups)
      : await studentGroup(db, context, form.groups);
  if (!group) return null;
  const [answered] = await db
    .select({ id: fr.id })
    .from(fr)
    .where(
      and(
        eq(fr.tenantId, context.tenantId),
        eq(fr.formId, form.id),
        eq(fr.respondentKey, respondentKey(form.id, context.membershipId)),
      ),
    );
  return {
    id: form.id,
    audience,
    evaluationTitle: form.evaluationTitle,
    questions: FEEDBACK_QUESTIONS[audience],
    answered: Boolean(answered),
  };
}

/** Open forms this person may answer (for a link on their home page). */
export async function openFormsFor(
  db: Database,
  context: AccessContext,
  audience: ImpactAudience,
): Promise<FeedbackFormView[]> {
  if (!(await isFeatureEnabled(db, context.tenantId, IMPACT_FLAG))) return [];
  const forms = await db
    .select({ id: ff.id })
    .from(ff)
    .innerJoin(
      ie,
      and(eq(ie.tenantId, ff.tenantId), eq(ie.id, ff.evaluationId)),
    )
    .where(
      and(
        eq(ff.tenantId, context.tenantId),
        eq(ff.audience, audience),
        eq(ff.status, "open"),
        eq(ie.status, "running"),
      ),
    );
  const out: FeedbackFormView[] = [];
  for (const f of forms) {
    const view = await feedbackFormFor(db, context, f.id, audience);
    if (view && !view.answered) out.push(view);
  }
  return out;
}

export const answerSchema = z.object({
  answers: z
    .array(
      z.coerce
        .number()
        .int("Choose 1 to 5.")
        .min(1, "Choose 1 to 5.")
        .max(5, "Choose 1 to 5."),
    )
    .min(1)
    .max(10),
  comment: text(300, "Keep the comment under 300 characters.").default(""),
});

/**
 * Saves one anonymous answer. Only the hash of the form and the person is kept (so nobody answers twice), the group,
 * the scale answers and (teachers only) a comment with names, numbers and emails left out by the person. Not audited
 * with the person: the audit row names the form only.
 */
export async function submitFeedback(
  db: Database,
  context: AccessContext,
  formId: string,
  audience: ImpactAudience,
  input: z.input<typeof answerSchema>,
): Promise<void> {
  const d = parse(answerSchema, input);
  const form = await feedbackFormFor(db, context, formId, audience);
  if (!form) throw new ImpactNotFoundError();
  if (form.answered) throw new ImpactStateError("You have already answered.");
  if (d.answers.length !== form.questions.length)
    throw new ImpactInputError("Answer every question.");
  const comment = audience === "teacher" && d.comment ? d.comment : null;
  if (comment && /\d{6,}|@/.test(comment))
    throw new ImpactInputError(
      "Leave phone numbers and emails out of the comment.",
    );
  await db.transaction(async (tx) => {
    const groups = (await openForm(tx, context.tenantId, formId, audience))
      ?.groups;
    if (!groups) throw new ImpactNotFoundError();
    const group =
      audience === "teacher"
        ? await teacherGroup(tx as unknown as Database, context, groups)
        : await studentGroup(tx, context, groups);
    if (!group) throw new ImpactNotFoundError();
    const inserted = await tx
      .insert(fr)
      .values({
        tenantId: context.tenantId,
        formId: form.id,
        respondentKey: respondentKey(form.id, context.membershipId),
        groupKey: group,
        answers: d.answers,
        comment,
      })
      .onConflictDoNothing()
      .returning({ id: fr.id });
    if (!inserted.length)
      throw new ImpactStateError("You have already answered.");
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: null,
      source: "app",
      action: "impact_form.answered",
      resourceType: "impact_feedback_form",
      resourceId: form.id,
      newValues: {},
      requestId: context.requestId ?? null,
    });
  });
}

export type FeedbackSummary = {
  formId: string;
  audience: ImpactAudience;
  phase: ImpactPhase;
  questions: readonly string[];
  total: number;
} & ReturnType<typeof summariseFeedback>;

async function feedbackSummaries(
  db: DbExecutor,
  tenantId: string,
  evaluationId: string,
): Promise<FeedbackSummary[]> {
  const forms = await db
    .select({ id: ff.id, audience: ff.audience, phase: ff.phase })
    .from(ff)
    .where(and(eq(ff.tenantId, tenantId), eq(ff.evaluationId, evaluationId)))
    .orderBy(asc(ff.phase), asc(ff.audience));
  const out: FeedbackSummary[] = [];
  for (const f of forms) {
    const rows = await db
      .select({
        groupKey: fr.groupKey,
        answers: fr.answers,
        comment: fr.comment,
      })
      .from(fr)
      .where(and(eq(fr.tenantId, tenantId), eq(fr.formId, f.id)));
    const questions = FEEDBACK_QUESTIONS[f.audience];
    out.push({
      formId: f.id,
      audience: f.audience,
      phase: f.phase,
      questions,
      total: rows.length,
      ...summariseFeedback(rows, questions.length),
    });
  }
  return out;
}

/** Summaries of every form of the evaluation, small groups hidden. Owner only. */
export async function getFeedbackSummaries(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<FeedbackSummary[] | null> {
  await owner(db, context);
  if (!idSchema.safeParse(id).success) return null;
  const [row] = await db
    .select({ id: ie.id })
    .from(ie)
    .where(and(eq(ie.tenantId, context.tenantId), eq(ie.id, id)));
  if (!row) return null;
  return feedbackSummaries(db, context.tenantId, row.id);
}

// ====================================================================
// Reliability and workload review
// ====================================================================

export type ReliabilityReview = {
  window: { from: string; to: string };
  jobs: number;
  failedJobs: number;
  activeStudents: number;
  aiCostMicroUsd: number;
  /** AI cost per active student per 30 days, in US cents; null with no students. */
  aiCentsPerStudentMonth: number | null;
  unansweredAssistantQuestions: number;
  /** Entered by the owner from the hosting provider and the support log. */
  uptimePercent: number | null;
  supportRequests: number | null;
};

export async function reliabilityReview(
  db: DbExecutor,
  tenantId: string,
  window: { from: string; to: string },
  entered: { uptimePercent: number | null; supportRequests: number | null },
): Promise<ReliabilityReview> {
  const tz = sql`coalesce((select timezone from tenant_settings where tenant_id = ${tenantId}), 'UTC')`;
  const inWindow = (column: ReturnType<typeof sql>) =>
    sql`(${column} at time zone ${tz})::date between ${window.from}::date and ${window.to}::date`;
  const r = await db.execute<{
    jobs: number;
    failed: number;
    students: number;
    ai: string;
    unanswered: number;
  }>(sql`
    select
      (select count(*)::int from notification_jobs j where j.tenant_id = ${tenantId} and ${inWindow(sql`j.created_at`)}) as jobs,
      (select count(*)::int from notification_jobs j where j.tenant_id = ${tenantId} and j.status = 'failed' and ${inWindow(sql`j.created_at`)}) as failed,
      (select count(distinct e.student_id)::int from student_enrollments e where e.tenant_id = ${tenantId} and e.status = 'active') as students,
      ((select coalesce(sum(u.cost_micro_usd), 0) from education_ai_usage u where u.tenant_id = ${tenantId} and ${inWindow(sql`u.created_at`)})
        + (select coalesce(sum(u.cost_micro_usd), 0) from assistant_usage u where u.tenant_id = ${tenantId} and ${inWindow(sql`u.created_at`)}))::text as ai,
      (select count(*)::int from assistant_question_requests q where q.tenant_id = ${tenantId} and ${inWindow(sql`q.created_at`)}) as unanswered`);
  const row = r.rows[0]!;
  const ai = Number(row.ai);
  const months = daysIn(window.from, window.to) / 30;
  return {
    window,
    jobs: row.jobs,
    failedJobs: row.failed,
    activeStudents: row.students,
    aiCostMicroUsd: ai,
    aiCentsPerStudentMonth:
      row.students > 0
        ? Math.round(
            (ai / 10_000 / row.students / Math.max(months, 1 / 30)) * 100,
          ) / 100
        : null,
    unansweredAssistantQuestions: row.unanswered,
    uptimePercent: entered.uptimePercent,
    supportRequests: entered.supportRequests,
  };
}

// ====================================================================
// The honest report and the improvement plan
// ====================================================================

export type ReportNumbers = {
  evaluation: {
    title: string;
    question: string;
    design: ImpactDesign;
    groups: string[];
    comparison: string[];
    baseline: { from: string; to: string };
    followUp: { from: string; to: string };
    changes: number;
  };
  measures: {
    measure: ImpactMeasure;
    rows: {
      phase: ImpactPhase;
      arm: ImpactArm;
      value: number | null;
      sampleSize: number | null;
      missingReason: string | null;
      source: string;
    }[];
  }[];
  reliability: ReliabilityReview;
  feedback: FeedbackSummary[];
};

export const reportSchema = z.object({
  improved: text(4000, "Keep each part under 4000 characters."),
  notImproved: text(4000, "Keep each part under 4000 characters.").pipe(
    z
      .string()
      .min(1, "Say what did not improve. A report without it cannot be saved."),
  ),
  uncertain: text(4000, "Keep each part under 4000 characters."),
  limits: text(4000, "Keep each part under 4000 characters.").pipe(
    z.string().min(1, "Write the known limits of the comparison."),
  ),
});

const optionalNumber = z.union([
  z.literal(""),
  z.coerce.number().min(0).max(100000),
]);

/**
 * Makes the report: a copy of the current numbers (measurements, the reliability review for the follow-up window, the
 * feedback summaries with small groups hidden) and the owner's words. Needs at least one follow-up number.
 */
export async function createReport(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof reportSchema> & {
    uptimePercent?: string;
    supportRequests?: string;
  },
): Promise<{ id: string }> {
  await owner(db, context);
  const d = parse(reportSchema, input);
  const uptime = parse(optionalNumber, input.uptimePercent ?? "");
  const support = parse(optionalNumber, input.supportRequests ?? "");
  return db.transaction(async (tx) => {
    const row = await lockedEvaluation(tx, context.tenantId, id);
    if (row.status !== "running")
      throw new ImpactStateError("Only a running evaluation gets a report.");
    const current = await tx
      .select({
        measure: im.measure,
        phase: im.phase,
        arm: im.arm,
        value: im.value,
        sampleSize: im.sampleSize,
        missingReason: im.missingReason,
        source: im.source,
      })
      .from(im)
      .where(
        and(
          eq(im.tenantId, context.tenantId),
          eq(im.evaluationId, row.id),
          isNull(im.supersededAt),
        ),
      )
      .orderBy(asc(im.measure), asc(im.phase), asc(im.arm));
    if (!current.some((m) => m.phase === "follow_up"))
      throw new ImpactStateError("Record the follow-up numbers first.");
    const changes = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.impactEvaluationChanges)
      .where(
        and(
          eq(schema.impactEvaluationChanges.tenantId, context.tenantId),
          eq(schema.impactEvaluationChanges.evaluationId, row.id),
        ),
      );
    const numbers: ReportNumbers = {
      evaluation: {
        title: row.title,
        question: row.question,
        design: row.design,
        groups: row.cohort.groups,
        comparison: row.cohort.comparison,
        baseline: { from: row.baselineFrom, to: row.baselineTo },
        followUp: { from: row.followUpFrom, to: row.followUpTo },
        changes: Number(changes[0]?.n ?? 0),
      },
      measures: row.measures.map((measure) => ({
        measure,
        rows: current
          .filter((m) => m.measure === measure)
          .map((m) => ({
            phase: m.phase,
            arm: m.arm,
            value: m.value === null ? null : Number(m.value),
            sampleSize: m.sampleSize,
            missingReason: m.missingReason,
            source: m.source,
          })),
      })),
      reliability: await reliabilityReview(
        tx,
        context.tenantId,
        { from: row.followUpFrom, to: row.followUpTo },
        {
          uptimePercent: uptime === "" ? null : uptime,
          supportRequests: support === "" ? null : support,
        },
      ),
      feedback: await feedbackSummaries(tx, context.tenantId, row.id),
    };
    const [made] = await tx
      .insert(rp)
      .values({
        tenantId: context.tenantId,
        evaluationId: row.id,
        numbers,
        improved: d.improved,
        notImproved: d.notImproved,
        uncertain: d.uncertain,
        limits: d.limits,
        createdByUserId: context.userId,
        updatedByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: rp.id });
    if (!made)
      throw new ImpactStateError("This evaluation already has a report.");
    await audit(
      tx,
      context,
      "impact_report.created",
      "impact_report",
      made.id,
      {
        evaluation: row.id,
      },
    );
    return { id: made.id };
  });
}

type ReportRow = typeof rp.$inferSelect;

async function lockedReport(
  tx: DbExecutor,
  tenantId: string,
  id: string,
): Promise<ReportRow> {
  if (!idSchema.safeParse(id).success) throw new ImpactNotFoundError();
  const [row] = await tx
    .select()
    .from(rp)
    .where(and(eq(rp.tenantId, tenantId), eq(rp.id, id)))
    .for("update");
  if (!row) throw new ImpactNotFoundError();
  return row;
}

/** Rewrites the words of a draft report (the numbers stay the copy taken when it was made). */
export async function updateReport(
  db: Database,
  context: AccessContext,
  reportId: string,
  input: z.input<typeof reportSchema>,
): Promise<void> {
  await owner(db, context);
  const d = parse(reportSchema, input);
  await db.transaction(async (tx) => {
    const row = await lockedReport(tx, context.tenantId, reportId);
    if (row.status === "final")
      throw new ImpactStateError("A final report does not change.");
    await tx
      .update(rp)
      .set({ ...d, updatedByUserId: context.userId })
      .where(eq(rp.id, row.id));
    await audit(tx, context, "impact_report.updated", "impact_report", row.id);
  });
}

/** Makes the report final and closes the evaluation: no more numbers, no more changes. */
export async function finaliseReport(
  db: Database,
  context: AccessContext,
  reportId: string,
): Promise<void> {
  await owner(db, context);
  await db.transaction(async (tx) => {
    const row = await lockedReport(tx, context.tenantId, reportId);
    if (row.status === "final")
      throw new ImpactStateError("It is already final.");
    await tx
      .update(rp)
      .set({
        status: "final",
        finalisedAt: new Date(),
        updatedByUserId: context.userId,
      })
      .where(eq(rp.id, row.id));
    await tx
      .update(ie)
      .set({ status: "reported", updatedByUserId: context.userId })
      .where(
        and(eq(ie.tenantId, context.tenantId), eq(ie.id, row.evaluationId)),
      );
    await audit(
      tx,
      context,
      "impact_report.finalised",
      "impact_report",
      row.id,
    );
  });
}

export type PlanItemView = {
  id: string;
  title: string;
  ownerName: string;
  dueOn: string;
  status: string;
  note: string | null;
  overdue: boolean;
};

export type ReportView = {
  id: string;
  evaluationId: string;
  status: "draft" | "final";
  numbers: ReportNumbers;
  improved: string;
  notImproved: string;
  uncertain: string;
  limits: string;
  createdAt: Date;
  finalisedAt: Date | null;
  groupLabels: Record<string, string>;
  plan: PlanItemView[];
  owners: { membershipId: string; name: string }[];
};

export async function getReport(
  db: Database,
  context: AccessContext,
  reportId: string,
): Promise<ReportView | null> {
  await owner(db, context);
  if (!idSchema.safeParse(reportId).success) return null;
  const [row] = await db
    .select()
    .from(rp)
    .where(and(eq(rp.tenantId, context.tenantId), eq(rp.id, reportId)));
  if (!row) return null;
  const numbers = row.numbers as unknown as ReportNumbers;
  const groupLabels: Record<string, string> = {};
  for (const key of [
    ...numbers.evaluation.groups,
    ...numbers.evaluation.comparison,
  ]) {
    const group = parseTimetableGroupKey(key);
    const info = group
      ? await loadAttendanceGroup(db, context.tenantId, group)
      : null;
    groupLabels[key] = info?.label ?? key;
  }
  for (const f of numbers.feedback)
    for (const g of f.groups)
      if (!groupLabels[g.groupKey]) {
        const [kind, gid] = g.groupKey.split(":");
        if (kind === "branch") {
          const [b] = await db
            .select({ name: schema.branches.name })
            .from(schema.branches)
            .where(
              and(
                eq(schema.branches.tenantId, context.tenantId),
                eq(schema.branches.id, gid!),
              ),
            );
          groupLabels[g.groupKey] = b?.name ?? g.groupKey;
        } else {
          const group = parseTimetableGroupKey(g.groupKey);
          const info = group
            ? await loadAttendanceGroup(db, context.tenantId, group)
            : null;
          groupLabels[g.groupKey] = info?.label ?? g.groupKey;
        }
      }
  const today = await institutionToday(db, context.tenantId);
  const plan = await db.execute<{
    id: string;
    title: string;
    owner_name: string;
    due_on: string;
    status: string;
    note: string | null;
  }>(sql`
    select i.id, i.title, coalesce(u.name, u.email) as owner_name, i.due_on::text, i.status, i.note
    from improvement_plan_items i
    join tenant_memberships m on m.tenant_id = i.tenant_id and m.id = i.owner_membership_id
    join users u on u.id = m.user_id
    where i.tenant_id = ${context.tenantId} and i.report_id = ${row.id}
    order by i.due_on, i.created_at`);
  const owners = await db.execute<{ membership_id: string; name: string }>(sql`
    select m.id as membership_id, coalesce(st.full_name, u.name, u.email) as name
    from tenant_memberships m
    join users u on u.id = m.user_id
    left join staff st on st.tenant_id = m.tenant_id and st.membership_id = m.id and st.archived_at is null
    where m.tenant_id = ${context.tenantId} and m.status = 'active'
      and (st.id is not null or m.id = ${context.membershipId}::uuid)
    order by 2`);
  return {
    id: row.id,
    evaluationId: row.evaluationId,
    status: row.status,
    numbers,
    improved: row.improved,
    notImproved: row.notImproved,
    uncertain: row.uncertain,
    limits: row.limits,
    createdAt: row.createdAt,
    finalisedAt: row.finalisedAt,
    groupLabels,
    plan: plan.rows.map((p) => ({
      id: p.id,
      title: p.title,
      ownerName: p.owner_name,
      dueOn: p.due_on,
      status: p.status,
      note: p.note,
      overdue: p.status === "open" && p.due_on < today,
    })),
    owners: owners.rows.map((o) => ({
      membershipId: o.membership_id,
      name: o.name,
    })),
  };
}

export const planItemSchema = z.object({
  title: text(200, "Keep it under 200 characters.").pipe(
    z.string().min(1, "Write what will be done."),
  ),
  ownerMembershipId: z.uuid("Choose who owns it."),
  dueOn: day,
});

async function planOwnerOk(
  db: DbExecutor,
  tenantId: string,
  membershipId: string,
) {
  const [m] = await db
    .select({ id: schema.tenantMemberships.id })
    .from(schema.tenantMemberships)
    .where(
      and(
        eq(schema.tenantMemberships.tenantId, tenantId),
        eq(schema.tenantMemberships.id, membershipId),
        eq(schema.tenantMemberships.status, "active"),
      ),
    );
  return Boolean(m);
}

/** Adds one line to the improvement plan of a final report. */
export async function addPlanItem(
  db: Database,
  context: AccessContext,
  reportId: string,
  input: z.input<typeof planItemSchema>,
): Promise<void> {
  await owner(db, context);
  const d = parse(planItemSchema, input);
  await db.transaction(async (tx) => {
    const report = await lockedReport(tx, context.tenantId, reportId);
    if (report.status !== "final")
      throw new ImpactStateError("Make the report final first.");
    if (!(await planOwnerOk(tx, context.tenantId, d.ownerMembershipId)))
      throw new ImpactNotFoundError();
    const today = await institutionToday(tx, context.tenantId);
    if (d.dueOn < today || d.dueOn > shiftDay(today, 366))
      throw new ImpactInputError("Choose a date within the next year.");
    const [item] = await tx
      .insert(pi)
      .values({
        tenantId: context.tenantId,
        reportId: report.id,
        title: d.title,
        ownerMembershipId: d.ownerMembershipId,
        dueOn: d.dueOn,
        createdByUserId: context.userId,
      })
      .returning({ id: pi.id });
    await audit(
      tx,
      context,
      "improvement_plan.item_added",
      "impact_report",
      report.id,
      {
        item: item!.id,
      },
    );
  });
}

/**
 * Starts the plan from the report: one line per line of "what did not improve", owned by the owner and due in 30 days,
 * to be reassigned as needed. Only when the plan is empty.
 */
export async function planFromReport(
  db: Database,
  context: AccessContext,
  reportId: string,
): Promise<{ created: number }> {
  await owner(db, context);
  return db.transaction(async (tx) => {
    const report = await lockedReport(tx, context.tenantId, reportId);
    if (report.status !== "final")
      throw new ImpactStateError("Make the report final first.");
    const [existing] = await tx
      .select({ id: pi.id })
      .from(pi)
      .where(and(eq(pi.tenantId, context.tenantId), eq(pi.reportId, report.id)))
      .limit(1);
    if (existing) throw new ImpactStateError("The plan already has lines.");
    const lines = report.notImproved
      .split(/\n+/)
      .map((l) => l.replace(/^[-•*\d.)\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 20)
      .map((l) => l.slice(0, 200));
    const today = await institutionToday(tx, context.tenantId);
    if (lines.length)
      await tx.insert(pi).values(
        lines.map((title) => ({
          tenantId: context.tenantId,
          reportId: report.id,
          title,
          ownerMembershipId: context.membershipId,
          dueOn: shiftDay(today, 30),
          createdByUserId: context.userId,
        })),
      );
    await audit(
      tx,
      context,
      "improvement_plan.created",
      "impact_report",
      report.id,
      {
        items: lines.length,
      },
    );
    return { created: lines.length };
  });
}

/** Closes a plan line as done or dropped, with an optional note. */
export async function closePlanItem(
  db: Database,
  context: AccessContext,
  itemId: string,
  input: { status: "done" | "dropped"; note?: string },
): Promise<void> {
  await owner(db, context);
  const d = parse(
    z.object({
      status: z.enum(["done", "dropped"]),
      note: text(500, "Keep the note under 500 characters.").default(""),
    }),
    input,
  );
  if (!idSchema.safeParse(itemId).success) throw new ImpactNotFoundError();
  await db.transaction(async (tx) => {
    const closed = await tx
      .update(pi)
      .set({ status: d.status, note: d.note || null, closedAt: new Date() })
      .where(
        and(
          eq(pi.tenantId, context.tenantId),
          eq(pi.id, itemId),
          eq(pi.status, "open"),
        ),
      )
      .returning({ id: pi.id, reportId: pi.reportId });
    if (!closed.length) throw new ImpactStateError("That line is not open.");
    await audit(
      tx,
      context,
      "improvement_plan.item_closed",
      "impact_report",
      closed[0]!.reportId,
      {
        item: itemId,
        status: d.status,
      },
    );
  });
}
