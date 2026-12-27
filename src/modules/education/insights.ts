import { compareClassNames } from "@/lib/text";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  EvidenceKind,
  EvidenceResult,
  RecommendationAction,
  RecommendationStatus,
  SummaryStatus,
} from "@/lib/db/schema/insights";
import type { TextProvider } from "@/integrations/ai-providers";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { canTeachGroup, institutionToday } from "@/modules/staff";
import { shiftDay } from "@/modules/attendance";
import {
  parseTimetableGroupKey,
  timetableGroupKey,
  type TimetableGroup,
} from "@/modules/timetable";
import type { Question } from "./activity-content";
import { runEducationModel } from "./ai";
import {
  judge,
  mistakePattern,
  normaliseAnswer,
  parseRating,
  ratingRequest,
  type Judgement,
} from "./insights-rules";
import { redactNote } from "./lessons";

/**
 * Understanding evidence and teacher insights (Phase 63, ADR-0068).
 *
 * Evidence is what a student did on one concept: a handed-in practice attempt (written automatically), an open answer
 * or a check the teacher rated, a delayed retention check, or a teacher's dated observation. Insights are counts over
 * that evidence with the evidence behind them; below the institute's minimum the page says "not enough evidence yet".
 * AI may suggest a rating for an open answer; only the teacher's rating is saved. Common mistakes and next steps are
 * proposed from fixed rules and decided by a teacher; a dismissed one stays dismissed. Published marks and attendance
 * are shown as context only. Nothing here is shown to a student or a parent, and nothing scores a teacher.
 *
 * Who: `insights.read` to look, `insights.record` to write, for a class or batch the person teaches in the concept's
 * subject, or (with `syllabus.manage`) any class or batch in their branches. Behind `education.insights`.
 */
export class InsightNotFoundError extends Error {
  constructor() {
    super("That was not found, or it is not yours to see.");
    this.name = "InsightNotFoundError";
  }
}
export class InsightInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsightInputError";
  }
}
export class InsightStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsightStateError";
  }
}

const ev = schema.assessmentEvidence;
const obs = schema.teacherObservations;
const rc = schema.retentionChecks;
const ms = schema.misconceptionSummaries;
const lr = schema.learningRecommendations;
const rs = schema.ratingSuggestions;
const idSchema = z.uuid();
const FLAG = "education.insights" as const;

export const DEFAULT_MIN_EVIDENCE = 3;
export const DEFAULT_RETENTION_DAYS = 14;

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

// ====================================================================
// Settings
// ====================================================================

export type InsightSettings = {
  minEvidence: number;
  retentionCheckDays: number;
};

export async function loadInsightSettings(
  db: DbExecutor,
  tenantId: string,
): Promise<InsightSettings> {
  const [row] = await db
    .select({
      minEvidence: schema.insightSettings.minEvidence,
      retentionCheckDays: schema.insightSettings.retentionCheckDays,
    })
    .from(schema.insightSettings)
    .where(eq(schema.insightSettings.tenantId, tenantId));
  return (
    row ?? {
      minEvidence: DEFAULT_MIN_EVIDENCE,
      retentionCheckDays: DEFAULT_RETENTION_DAYS,
    }
  );
}

export const settingsSchema = z.object({
  minEvidence: z.coerce
    .number("Enter a whole number.")
    .int("Enter a whole number.")
    .min(2, "At least 2 pieces of evidence are needed before any conclusion.")
    .max(10, "Use at most 10."),
  retentionCheckDays: z.coerce
    .number("Enter a whole number of days.")
    .int("Enter a whole number of days.")
    .min(3, "Check again at least 3 days after teaching.")
    .max(90, "Check again within 90 days."),
});

/** Minimum evidence and retention check delay (`insights.configure`, every branch). Audited. */
export async function setInsightSettings(
  db: Database,
  context: AccessContext,
  input: z.input<typeof settingsSchema>,
): Promise<void> {
  assertCanAcrossAllBranches(context, "insights.configure");
  await assertFeature(db, context.tenantId, FLAG);
  const data = settingsSchema.parse(input);
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.insightSettings)
      .values({
        tenantId: context.tenantId,
        ...data,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: schema.insightSettings.tenantId,
        set: { ...data, updatedByUserId: context.userId },
      });
    await audit(
      tx,
      context,
      "insights.settings_set",
      "insight_settings",
      context.tenantId,
      data,
    );
  });
}

// ====================================================================
// Practice evidence (written when an attempt is handed in)
// ====================================================================

// Written in the practice hand-in transaction; kept in its own module so practice does not load the AI code.
export { recordPracticeEvidence } from "./practice-evidence";

// ====================================================================
// Scope
// ====================================================================

type Group = TimetableGroup;

export type InsightScope = {
  group: Group;
  groupKey: string;
  groupLabel: string;
  branchId: string;
  branchProgramId: string;
  concept: {
    id: string;
    title: string;
    subjectId: string;
    subjectName: string;
  };
};

/** Whether this person may see or write insights for this class or batch in this subject. */
async function mayUseGroup(
  db: DbExecutor,
  context: AccessContext,
  group: Group,
  branchId: string,
  subjectId: string,
): Promise<boolean> {
  if (!canAccessBranch(context, branchId)) return false;
  if (can(context, "syllabus.manage")) return true;
  return canTeachGroup(db as Database, context, { ...group, subjectId });
}

async function loadConceptRow(
  db: DbExecutor,
  tenantId: string,
  conceptId: string,
) {
  if (!idSchema.safeParse(conceptId).success) return null;
  const [row] = await db
    .select({
      id: schema.concepts.id,
      title: schema.concepts.title,
      subjectId: schema.concepts.subjectId,
      branchProgramId: schema.concepts.branchProgramId,
      subjectName: schema.subjects.name,
    })
    .from(schema.concepts)
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, schema.concepts.tenantId),
        eq(schema.subjects.id, schema.concepts.subjectId),
      ),
    )
    .where(
      and(
        eq(schema.concepts.tenantId, tenantId),
        eq(schema.concepts.id, conceptId),
      ),
    );
  return row ?? null;
}

/** The class or batch and concept, if this person may use them. Null for anything else (never says why). */
export async function loadInsightScope(
  db: DbExecutor,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<InsightScope | null> {
  if (!can(context, "insights.read")) return null;
  const group = parseTimetableGroupKey(groupKey);
  if (!group) return null;
  const [info, concept] = await Promise.all([
    loadAttendanceGroup(db, context.tenantId, group),
    loadConceptRow(db, context.tenantId, conceptId),
  ]);
  if (!info || !concept || concept.branchProgramId !== info.branchProgramId)
    return null;
  if (
    !(await mayUseGroup(db, context, group, info.branchId, concept.subjectId))
  )
    return null;
  return {
    group,
    groupKey: timetableGroupKey(group),
    groupLabel: info.label,
    branchId: info.branchId,
    branchProgramId: info.branchProgramId,
    concept: {
      id: concept.id,
      title: concept.title,
      subjectId: concept.subjectId,
      subjectName: concept.subjectName,
    },
  };
}

async function writableScope(
  db: DbExecutor,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<InsightScope> {
  assertCan(context, "insights.record");
  const scope = await loadInsightScope(db, context, groupKey, conceptId);
  if (!scope) throw new InsightNotFoundError();
  return scope;
}

export type RosterChild = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
};

/** Active enrollments now in the class or batch, alphabetical (never ordered by results). */
export async function insightRoster(
  db: DbExecutor,
  tenantId: string,
  group: Group,
  branchProgramId: string,
): Promise<RosterChild[]> {
  const joined =
    "sectionId" in group
      ? sql`from enrollment_placements p
            join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            where p.tenant_id = ${tenantId} and p.section_id = ${group.sectionId} and p.ended_at is null`
      : sql`from enrollment_batch_assignments p
            join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            where p.tenant_id = ${tenantId} and p.batch_id = ${group.batchId} and p.ended_at is null`;
  const result = await db.execute<{
    enrollment_id: string;
    student_id: string;
    full_name: string;
  }>(sql`select e.id as enrollment_id, s.id as student_id, s.full_name ${joined}
         and e.status = 'active' and e.branch_program_id = ${branchProgramId}
         order by s.full_name, s.id`);
  return result.rows.map((r) => ({
    enrollmentId: r.enrollment_id,
    studentId: r.student_id,
    fullName: r.full_name,
  }));
}

async function childInScope(
  db: DbExecutor,
  scope: InsightScope,
  tenantId: string,
  enrollmentId: string,
): Promise<RosterChild> {
  if (!idSchema.safeParse(enrollmentId).success)
    throw new InsightNotFoundError();
  const child = (
    await insightRoster(db, tenantId, scope.group, scope.branchProgramId)
  ).find((r) => r.enrollmentId === enrollmentId);
  if (!child) throw new InsightNotFoundError();
  return child;
}

const groupColumns = (group: Group) =>
  "sectionId" in group
    ? { sectionId: group.sectionId, batchId: null }
    : { sectionId: null, batchId: group.batchId };

const groupWhere = (
  table: { sectionId: AnyPgColumn; batchId: AnyPgColumn },
  group: Group,
) =>
  "sectionId" in group
    ? eq(table.sectionId, group.sectionId)
    : eq(table.batchId, group.batchId);

// ====================================================================
// Listing: which classes and concepts to look at
// ====================================================================

export type InsightChoice = {
  groupKey: string;
  groupLabel: string;
  conceptId: string;
  conceptTitle: string;
  subjectName: string;
  lastTaughtOn: string | null;
  evidence: number;
  checksDue: number;
};

/**
 * Concepts taught to (or practised in) the classes and batches this person may use, with how much evidence there is
 * and whether a retention check is due. Ordered by class, then most recently taught.
 */
export async function listInsightChoices(
  db: Database,
  context: AccessContext,
): Promise<InsightChoice[]> {
  if (!can(context, "insights.read")) return [];
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return [];
  const t = context.tenantId;
  const result = await db.execute<{
    section_id: string | null;
    batch_id: string | null;
    concept_id: string;
    last_taught: string | null;
  }>(sql`
    with taught as (
      select r.section_id, r.batch_id, x.concept_id, max(r.taught_on)::text as last_taught
      from lesson_concepts x
      join lesson_records r on r.tenant_id = x.tenant_id and r.id = x.record_id and r.version = x.record_version
      where x.tenant_id = ${t} and x.concept_id is not null and x.review_status = 'accepted' and r.status <> 'draft'
      group by r.section_id, r.batch_id, x.concept_id
    ), practised as (
      select g.section_id, null::uuid as batch_id, act.concept_id, null::text as last_taught
      from activity_assignments g join learning_activities act on act.tenant_id = g.tenant_id and act.id = g.activity_id
      where g.tenant_id = ${t} and g.section_id is not null and act.status in ('published', 'archived')
      union
      select null::uuid, g.batch_id, act.concept_id, null::text
      from activity_assignments g join learning_activities act on act.tenant_id = g.tenant_id and act.id = g.activity_id
      where g.tenant_id = ${t} and g.batch_id is not null and act.status in ('published', 'archived')
    )
    select section_id, batch_id, concept_id, max(last_taught) as last_taught
    from (select * from taught union all select * from practised) x
    group by section_id, batch_id, concept_id
    limit 600`);
  const out: InsightChoice[] = [];
  const scopes = new Map<string, InsightScope | null>();
  for (const r of result.rows) {
    const key = timetableGroupKey(
      r.section_id ? { sectionId: r.section_id } : { batchId: r.batch_id! },
    );
    const cacheKey = `${key}|${r.concept_id}`;
    if (!scopes.has(cacheKey))
      scopes.set(
        cacheKey,
        await loadInsightScope(db, context, key, r.concept_id),
      );
    const scope = scopes.get(cacheKey);
    if (!scope) continue;
    out.push({
      groupKey: scope.groupKey,
      groupLabel: scope.groupLabel,
      conceptId: scope.concept.id,
      conceptTitle: scope.concept.title,
      subjectName: scope.concept.subjectName,
      lastTaughtOn: r.last_taught,
      evidence: 0,
      checksDue: 0,
    });
  }
  if (!out.length) return out;
  const counts = await db.execute<{
    concept_id: string;
    section_id: string | null;
    batch_id: string | null;
    n: number;
  }>(sql`
    select v.concept_id, p.section_id, null::uuid as batch_id, count(*)::int as n
    from assessment_evidence v
    join enrollment_placements p on p.tenant_id = v.tenant_id and p.enrollment_id = v.enrollment_id and p.ended_at is null
    where v.tenant_id = ${t} and v.withdrawn_at is null group by v.concept_id, p.section_id
    union all
    select v.concept_id, null::uuid, b.batch_id, count(*)::int
    from assessment_evidence v
    join enrollment_batch_assignments b on b.tenant_id = v.tenant_id and b.enrollment_id = v.enrollment_id and b.ended_at is null
    where v.tenant_id = ${t} and v.withdrawn_at is null group by v.concept_id, b.batch_id`);
  const due = await db
    .select({
      conceptId: rc.conceptId,
      sectionId: rc.sectionId,
      batchId: rc.batchId,
    })
    .from(rc)
    .where(and(eq(rc.tenantId, t), eq(rc.status, "due")));
  for (const c of out) {
    const g = parseTimetableGroupKey(c.groupKey)!;
    const sameGroup = (s: string | null, b: string | null) =>
      "sectionId" in g ? s === g.sectionId : b === g.batchId;
    c.evidence = counts.rows
      .filter(
        (r) =>
          r.concept_id === c.conceptId && sameGroup(r.section_id, r.batch_id),
      )
      .reduce((n, r) => n + Number(r.n), 0);
    c.checksDue = due.filter(
      (d) => d.conceptId === c.conceptId && sameGroup(d.sectionId, d.batchId),
    ).length;
  }
  return out.sort(
    (a, b) =>
      compareClassNames(a.groupLabel, b.groupLabel) ||
      (b.lastTaughtOn ?? "").localeCompare(a.lastTaughtOn ?? "") ||
      a.conceptTitle.localeCompare(b.conceptTitle),
  );
}

// ====================================================================
// The concept page for one class or batch
// ====================================================================

export type EvidenceItem = {
  id: string;
  enrollmentId: string;
  type: EvidenceKind;
  result: EvidenceResult;
  recordedAt: Date;
  note: string;
  attemptId: string | null;
  recordedByName: string | null;
  detail: Record<string, number>;
};

export type ChildInsight = RosterChild & {
  judgement: Judgement;
  counts: Record<EvidenceResult, number>;
  evidence: EvidenceItem[];
};

export type OpenAnswer = {
  attemptId: string;
  questionIndex: number;
  enrollmentId: string;
  childName: string;
  activityTitle: string;
  questionType: Question["type"];
  prompt: string;
  expected: string;
  rubric: string;
  answer: string;
  submittedAt: Date;
  suggestion: { result: EvidenceResult; reason: string } | null;
};

export type CommonMistake = {
  activityId: string;
  activityTitle: string;
  questionIndex: number;
  prompt: string;
  answer: string;
  children: number;
};

export type SummaryView = {
  id: string;
  pattern: string;
  supportingCount: number;
  source: "system" | "teacher";
  status: SummaryStatus;
  reviewedByName: string | null;
};

export type RecommendationView = {
  id: string;
  action: RecommendationAction;
  text: string;
  suggestedText: string;
  status: RecommendationStatus;
  source: "system" | "teacher";
  enrollmentId: string | null;
  childName: string | null;
  evidenceIds: string[];
  reviewedByName: string | null;
};

export type RetentionCheckView = {
  id: string;
  firstTaughtOn: string;
  dueOn: string;
  status: "due" | "done" | "cancelled";
  recorded: number;
};

export type ConceptInsight = {
  scope: InsightScope;
  settings: InsightSettings;
  canRecord: boolean;
  totalEvidence: number;
  /** Below the minimum the page shows no conclusion at all. */
  enoughEvidence: boolean;
  byType: Record<EvidenceKind, number>;
  children: ChildInsight[];
  mayNeedHelp: ChildInsight[];
  openAnswers: OpenAnswer[];
  mistakes: CommonMistake[];
  summaries: SummaryView[];
  recommendations: RecommendationView[];
  retentionChecks: RetentionCheckView[];
};

const EMPTY_TYPES = (): Record<EvidenceKind, number> => ({
  practice: 0,
  explanation_check: 0,
  application_check: 0,
  delayed_retention: 0,
  teacher_observation: 0,
});

async function evidenceOf(
  db: DbExecutor,
  tenantId: string,
  conceptId: string | null,
  enrollmentIds: string[],
): Promise<(EvidenceItem & { conceptId: string })[]> {
  if (!enrollmentIds.length) return [];
  const u = schema.users;
  const rows = await db
    .select({
      id: ev.id,
      conceptId: ev.conceptId,
      enrollmentId: ev.enrollmentId,
      type: ev.evidenceType,
      result: ev.result,
      recordedAt: ev.recordedAt,
      note: ev.note,
      attemptId: ev.attemptId,
      detail: ev.detail,
      recordedByName: u.name,
    })
    .from(ev)
    .leftJoin(u, eq(u.id, ev.recordedByUserId))
    .where(
      and(
        eq(ev.tenantId, tenantId),
        conceptId ? eq(ev.conceptId, conceptId) : undefined,
        inArray(ev.enrollmentId, enrollmentIds),
        sql`${ev.withdrawnAt} is null`,
      ),
    )
    .orderBy(sql`${ev.recordedAt} desc`, ev.id);
  return rows;
}

/** Open answers handed in by these children on this concept that no teacher has rated yet. */
async function openAnswersOf(
  db: DbExecutor,
  tenantId: string,
  conceptId: string,
  children: RosterChild[],
): Promise<OpenAnswer[]> {
  if (!children.length) return [];
  const names = new Map(children.map((c) => [c.enrollmentId, c.fullName]));
  const rows = await db.execute<{
    attempt_id: string;
    question_index: number;
    enrollment_id: string;
    title: string;
    content: { questions?: Question[] };
    responses: string[];
    submitted_at: Date;
    suggested: EvidenceResult | null;
    reason: string | null;
  }>(sql`
    select a.id as attempt_id, f.question_index, a.enrollment_id, act.title, act.content, a.responses, a.submitted_at,
      s.suggested_result as suggested, s.reason
    from attempt_feedback f
    join student_attempts a on a.tenant_id = f.tenant_id and a.id = f.attempt_id
    join learning_activities act on act.tenant_id = a.tenant_id and act.id = a.activity_id
    left join rating_suggestions s on s.tenant_id = f.tenant_id and s.attempt_id = f.attempt_id and s.question_index = f.question_index
    where f.tenant_id = ${tenantId} and f.outcome = 'teacher_to_review' and a.status = 'submitted'
      and act.concept_id = ${conceptId}
      and a.enrollment_id in (${sql.join(
        children.map((c) => sql`${c.enrollmentId}::uuid`),
        sql`, `,
      )})
      and not exists (select 1 from assessment_evidence v where v.tenant_id = f.tenant_id and v.attempt_id = f.attempt_id
        and v.question_index = f.question_index and v.withdrawn_at is null)
    order by a.submitted_at desc, f.question_index
    limit 100`);
  return rows.rows.map((r) => {
    const q = r.content.questions?.[r.question_index];
    return {
      attemptId: r.attempt_id,
      questionIndex: r.question_index,
      enrollmentId: r.enrollment_id,
      childName: names.get(r.enrollment_id) ?? "",
      activityTitle: r.title,
      questionType: q?.type ?? "short_answer",
      prompt: q?.prompt ?? "",
      expected: q?.answer ?? "",
      rubric: q?.rubric ?? "",
      answer: r.responses[r.question_index] ?? "",
      submittedAt: r.submitted_at,
      suggestion: r.suggested
        ? { result: r.suggested, reason: r.reason ?? "" }
        : null,
    };
  });
}

/** Answers that are not right yet and were given by at least two children to the same question. */
async function commonMistakesOf(
  db: DbExecutor,
  tenantId: string,
  conceptId: string,
  children: RosterChild[],
): Promise<CommonMistake[]> {
  if (!children.length) return [];
  const rows = await db.execute<{
    activity_id: string;
    title: string;
    content: { questions?: Question[] };
    question_index: number;
    response: string;
    enrollment_id: string;
  }>(sql`
    select act.id as activity_id, act.title, act.content, f.question_index,
      a.responses ->> f.question_index as response, a.enrollment_id
    from attempt_feedback f
    join student_attempts a on a.tenant_id = f.tenant_id and a.id = f.attempt_id
    join learning_activities act on act.tenant_id = a.tenant_id and act.id = a.activity_id
    where f.tenant_id = ${tenantId} and f.outcome = 'not_yet' and a.status = 'submitted' and act.concept_id = ${conceptId}
      and a.enrollment_id in (${sql.join(
        children.map((c) => sql`${c.enrollmentId}::uuid`),
        sql`, `,
      )})
    limit 3000`);
  const groups = new Map<string, CommonMistake & { who: Set<string> }>();
  for (const r of rows.rows) {
    const answer = normaliseAnswer(r.response ?? "");
    if (!answer) continue;
    const key = `${r.activity_id}|${r.question_index}|${answer}`;
    const g = groups.get(key) ?? {
      activityId: r.activity_id,
      activityTitle: r.title,
      questionIndex: r.question_index,
      prompt: r.content.questions?.[r.question_index]?.prompt ?? "",
      answer,
      children: 0,
      who: new Set<string>(),
    };
    g.who.add(r.enrollment_id);
    g.children = g.who.size;
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => g.children >= 2)
    .sort(
      (a, b) =>
        b.children - a.children ||
        a.activityTitle.localeCompare(b.activityTitle) ||
        a.questionIndex - b.questionIndex,
    )
    .map((g) => ({
      activityId: g.activityId,
      activityTitle: g.activityTitle,
      questionIndex: g.questionIndex,
      prompt: g.prompt,
      answer: g.answer,
      children: g.children,
    }));
}

/** The teacher's page for one concept in one class or batch. Null when the person may not see it. */
export async function getConceptInsight(
  db: Database,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<ConceptInsight | null> {
  assertCan(context, "insights.read");
  await assertFeature(db, context.tenantId, FLAG);
  const scope = await loadInsightScope(db, context, groupKey, conceptId);
  if (!scope) return null;
  const t = context.tenantId;
  const [settings, children] = await Promise.all([
    loadInsightSettings(db, t),
    insightRoster(db, t, scope.group, scope.branchProgramId),
  ]);
  const ids = children.map((c) => c.enrollmentId);
  const evidence = await evidenceOf(db, t, scope.concept.id, ids);
  const byType = EMPTY_TYPES();
  for (const e of evidence) byType[e.type] += 1;
  const enoughEvidence = evidence.length >= settings.minEvidence;
  const insights: ChildInsight[] = children.map((c) => {
    const mine = evidence.filter((e) => e.enrollmentId === c.enrollmentId);
    const counts: Record<EvidenceResult, number> = {
      understood: 0,
      partly: 0,
      not_yet: 0,
    };
    for (const e of mine) counts[e.result] += 1;
    return {
      ...c,
      judgement: judge(mine, settings.minEvidence),
      counts,
      evidence: mine,
    };
  });
  const u = schema.users;
  const [openAnswers, mistakes, summaries, recommendations, checks] =
    await Promise.all([
      openAnswersOf(db, t, scope.concept.id, children),
      commonMistakesOf(db, t, scope.concept.id, children),
      db
        .select({
          id: ms.id,
          pattern: ms.pattern,
          supportingCount: ms.supportingCount,
          source: ms.source,
          status: ms.reviewStatus,
          reviewedByName: u.name,
        })
        .from(ms)
        .leftJoin(u, eq(u.id, ms.reviewedByUserId))
        .where(
          and(
            eq(ms.tenantId, t),
            eq(ms.conceptId, scope.concept.id),
            groupWhere(ms, scope.group),
          ),
        )
        .orderBy(ms.createdAt),
      db
        .select({
          id: lr.id,
          action: lr.action,
          suggestedText: lr.suggestedText,
          finalText: lr.finalText,
          status: lr.status,
          source: lr.source,
          enrollmentId: lr.enrollmentId,
          evidenceIds: lr.evidenceIds,
          reviewedByName: u.name,
        })
        .from(lr)
        .leftJoin(u, eq(u.id, lr.reviewedByUserId))
        .where(
          and(
            eq(lr.tenantId, t),
            eq(lr.conceptId, scope.concept.id),
            groupWhere(lr, scope.group),
          ),
        )
        .orderBy(lr.createdAt),
      db.execute<{
        id: string;
        first_taught_on: string;
        due_on: string;
        status: "due" | "done" | "cancelled";
        recorded: number;
      }>(sql`
        select r.id, r.first_taught_on::text, r.due_on::text, r.status,
          (select count(*) from assessment_evidence v where v.tenant_id = r.tenant_id and v.retention_check_id = r.id
             and v.withdrawn_at is null)::int as recorded
        from retention_checks r
        where r.tenant_id = ${t} and r.concept_id = ${scope.concept.id}
          and ${"sectionId" in scope.group ? sql`r.section_id = ${scope.group.sectionId}` : sql`r.batch_id = ${scope.group.batchId}`}
        order by r.due_on desc`),
    ]);
  const names = new Map(children.map((c) => [c.enrollmentId, c.fullName]));
  return {
    scope,
    settings,
    canRecord: can(context, "insights.record"),
    totalEvidence: evidence.length,
    enoughEvidence,
    byType,
    children: insights,
    mayNeedHelp: enoughEvidence
      ? insights.filter((c) => c.judgement.state === "may_need_help")
      : [],
    openAnswers,
    mistakes: enoughEvidence ? mistakes : [],
    summaries,
    recommendations: recommendations.map((r) => ({
      id: r.id,
      action: r.action,
      text: r.finalText ?? r.suggestedText,
      suggestedText: r.suggestedText,
      status: r.status,
      source: r.source,
      enrollmentId: r.enrollmentId,
      childName: r.enrollmentId ? (names.get(r.enrollmentId) ?? null) : null,
      evidenceIds: r.evidenceIds,
      reviewedByName: r.reviewedByName,
    })),
    retentionChecks: checks.rows.map((c) => ({
      id: c.id,
      firstTaughtOn: c.first_taught_on,
      dueOn: c.due_on,
      status: c.status,
      recorded: Number(c.recorded),
    })),
  };
}

// ====================================================================
// One student's concepts (staff only)
// ====================================================================

export type StudentConcept = {
  conceptId: string;
  conceptTitle: string;
  subjectName: string;
  groupKey: string;
  judgement: Judgement;
  counts: Record<EvidenceResult, number>;
  evidence: EvidenceItem[];
};

export type StudentConcepts = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  groups: { key: string; label: string }[];
  settings: InsightSettings;
  concepts: StudentConcept[];
  observations: {
    id: string;
    observedOn: string;
    note: string;
    conceptTitle: string | null;
    writtenByName: string;
    mine: boolean;
  }[];
  /** Context only, never a measure of the child: the last 30 days of registers and published results. */
  context: {
    attendance: {
      present: number;
      absent: number;
      late: number;
      leave: number;
    };
    results: { exam: string; percent: string | null; publishedAt: Date }[];
  };
};

async function currentGroups(
  db: DbExecutor,
  tenantId: string,
  enrollmentId: string,
): Promise<Group[]> {
  const rows = await db.execute<{
    section_id: string | null;
    batch_id: string | null;
  }>(sql`
    select p.section_id, null::uuid as batch_id from enrollment_placements p
    where p.tenant_id = ${tenantId} and p.enrollment_id = ${enrollmentId} and p.ended_at is null
    union all
    select null::uuid, b.batch_id from enrollment_batch_assignments b
    where b.tenant_id = ${tenantId} and b.enrollment_id = ${enrollmentId} and b.ended_at is null`);
  return rows.rows.map((r) =>
    r.section_id ? { sectionId: r.section_id } : { batchId: r.batch_id! },
  );
}

/**
 * The concepts one student has evidence on, each with the evidence behind it, for staff who may use one of the
 * student's current classes or batches in that concept's subject. Null when there is none.
 */
export async function getStudentConcepts(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
): Promise<StudentConcepts | null> {
  assertCan(context, "insights.read");
  await assertFeature(db, context.tenantId, FLAG);
  if (!idSchema.safeParse(enrollmentId).success) return null;
  const t = context.tenantId;
  const [student] = await db
    .select({
      studentId: schema.studentEnrollments.studentId,
      fullName: schema.students.fullName,
      branchProgramId: schema.studentEnrollments.branchProgramId,
    })
    .from(schema.studentEnrollments)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, schema.studentEnrollments.tenantId),
        eq(schema.students.id, schema.studentEnrollments.studentId),
      ),
    )
    .where(
      and(
        eq(schema.studentEnrollments.tenantId, t),
        eq(schema.studentEnrollments.id, enrollmentId),
        eq(schema.studentEnrollments.status, "active"),
      ),
    );
  if (!student) return null;
  const groups = await currentGroups(db, t, enrollmentId);
  const evidence = await evidenceOf(db, t, null, [enrollmentId]);
  const conceptIds = [...new Set(evidence.map((e) => e.conceptId))];
  // Concepts with an observation but no evidence still show the observation below.
  const observationRows = await db
    .select({
      id: obs.id,
      observedOn: obs.observedOn,
      note: obs.note,
      conceptId: obs.conceptId,
      writtenBy: obs.writtenByUserId,
      writtenByName: schema.users.name,
    })
    .from(obs)
    .innerJoin(schema.users, eq(schema.users.id, obs.writtenByUserId))
    .where(
      and(
        eq(obs.tenantId, t),
        eq(obs.enrollmentId, enrollmentId),
        sql`${obs.withdrawnAt} is null`,
      ),
    )
    .orderBy(sql`${obs.observedOn} desc`, sql`${obs.createdAt} desc`)
    .limit(50);
  const settings = await loadInsightSettings(db, t);
  const labels = new Map<string, string>();
  const allowedConcept = new Map<
    string,
    { key: string; title: string; subject: string } | null
  >();
  let anyGroup = false;
  for (const conceptId of new Set([
    ...conceptIds,
    ...observationRows.map((o) => o.conceptId).filter((x): x is string => !!x),
  ])) {
    let found: { key: string; title: string; subject: string } | null = null;
    for (const g of groups) {
      const scope = await loadInsightScope(
        db,
        context,
        timetableGroupKey(g),
        conceptId,
      );
      if (scope) {
        labels.set(scope.groupKey, scope.groupLabel);
        found = {
          key: scope.groupKey,
          title: scope.concept.title,
          subject: scope.concept.subjectName,
        };
        break;
      }
    }
    allowedConcept.set(conceptId, found);
    if (found) anyGroup = true;
  }
  // Without any concept to show, the person still needs to teach or oversee one of the child's groups.
  if (!anyGroup) {
    for (const g of groups) {
      const info = await loadAttendanceGroup(db, t, g);
      if (!info || !canAccessBranch(context, info.branchId)) continue;
      if (
        can(context, "syllabus.manage") ||
        (await canTeachGroup(db, context, g))
      ) {
        anyGroup = true;
        labels.set(timetableGroupKey(g), info.label);
      }
    }
  }
  if (!anyGroup) return null;
  const concepts: StudentConcept[] = [];
  for (const conceptId of conceptIds) {
    const allowed = allowedConcept.get(conceptId);
    if (!allowed) continue;
    const mine = evidence.filter((e) => e.conceptId === conceptId);
    const counts: Record<EvidenceResult, number> = {
      understood: 0,
      partly: 0,
      not_yet: 0,
    };
    for (const e of mine) counts[e.result] += 1;
    concepts.push({
      conceptId,
      conceptTitle: allowed.title,
      subjectName: allowed.subject,
      groupKey: allowed.key,
      judgement: judge(mine, settings.minEvidence),
      counts,
      evidence: mine,
    });
  }
  concepts.sort(
    (a, b) =>
      a.subjectName.localeCompare(b.subjectName) ||
      a.conceptTitle.localeCompare(b.conceptTitle),
  );
  const today = await institutionToday(db, t);
  const [attendance, results] = await Promise.all([
    db.execute<{ status: string; n: number }>(sql`
      select r.status, count(*)::int as n from attendance_records r
      join attendance_sessions s on s.tenant_id = r.tenant_id and s.id = r.session_id
      where r.tenant_id = ${t} and r.enrollment_id = ${enrollmentId}
        and s.session_date between ${shiftDay(today, -29)}::date and ${today}::date
      group by r.status`),
    db.execute<{
      exam: string;
      percent: string | null;
      published_at: Date;
    }>(sql`
      select x.name as exam, s.percent::text as percent, p.published_at
      from result_publication_students s
      join result_publications p on p.tenant_id = s.tenant_id and p.id = s.publication_id
      join examinations x on x.tenant_id = p.tenant_id and x.id = p.examination_id
      where s.tenant_id = ${t} and s.enrollment_id = ${enrollmentId} and p.status in ('published', 'corrected')
      order by p.published_at desc limit 5`),
  ]);
  const count = (status: string) =>
    Number(attendance.rows.find((r) => r.status === status)?.n ?? 0);
  return {
    enrollmentId,
    studentId: student.studentId,
    fullName: student.fullName,
    groups: [...labels].map(([key, label]) => ({ key, label })),
    settings,
    concepts,
    observations: observationRows
      .filter((o) => !o.conceptId || allowedConcept.get(o.conceptId))
      .map((o) => ({
        id: o.id,
        observedOn: o.observedOn,
        note: o.note,
        conceptTitle: o.conceptId
          ? (allowedConcept.get(o.conceptId)?.title ?? null)
          : null,
        writtenByName: o.writtenByName,
        mine: o.writtenBy === context.userId,
      })),
    context: {
      attendance: {
        present: count("present"),
        absent: count("absent"),
        late: count("late"),
        leave: count("leave"),
      },
      results: results.rows.map((r) => ({
        exam: r.exam,
        percent: r.percent,
        publishedAt: r.published_at,
      })),
    },
  };
}

// ====================================================================
// Recording evidence
// ====================================================================

const resultSchema = z.enum(
  ["understood", "partly", "not_yet"],
  "Choose how it went.",
);
const noteSchema = text(300, "Keep the note to 300 characters.");

export const observationSchema = z.object({
  groupKey: z.string(),
  enrollmentId: z.string(),
  conceptId: z.string(),
  observedOn: z.iso.date("Enter the date."),
  note: text(600, "Keep the observation to 600 characters.").pipe(
    z.string().min(1, "Write what you saw."),
  ),
  /** Optional: how the child did on the concept, which makes the observation evidence. */
  result: z.union([resultSchema, z.literal("")]).default(""),
  /** Phase 69: optional context, such as "worked on paper". */
  context: text(200, "Keep the context to 200 characters.").default(""),
});

/**
 * A teacher's dated observation of one child in a class they teach. With a concept and a result it is also evidence
 * (`teacher_observation`). Kept as written; withdrawn with a reason. Audited without the note's text.
 */
export async function recordObservation(
  db: Database,
  context: AccessContext,
  input: z.input<typeof observationSchema>,
): Promise<{ id: string; evidenceId: string | null }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = observationSchema.parse(input);
  return db.transaction(async (tx) => {
    const today = await institutionToday(tx, context.tenantId);
    if (data.observedOn > today || data.observedOn < shiftDay(today, -30))
      throw new InsightInputError(
        "Use a date in the last 30 days, not in the future.",
      );
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      data.conceptId,
    );
    const child = await childInScope(
      tx,
      scope,
      context.tenantId,
      data.enrollmentId,
    );
    const [row] = await tx
      .insert(obs)
      .values({
        tenantId: context.tenantId,
        studentId: child.studentId,
        enrollmentId: child.enrollmentId,
        conceptId: scope.concept.id,
        observedOn: data.observedOn,
        note: data.note,
        context: data.context,
        writtenByUserId: context.userId,
      })
      .returning({ id: obs.id });
    let evidenceId: string | null = null;
    if (data.result) {
      const [e] = await tx
        .insert(ev)
        .values({
          tenantId: context.tenantId,
          studentId: child.studentId,
          enrollmentId: child.enrollmentId,
          conceptId: scope.concept.id,
          evidenceType: "teacher_observation",
          result: data.result,
          observationId: row!.id,
          recordedByUserId: context.userId,
          // Today's observation is as recent as anything else recorded today; an earlier day's sorts at its noon.
          recordedAt:
            data.observedOn === today
              ? new Date()
              : new Date(`${data.observedOn}T12:00:00Z`),
        })
        .returning({ id: ev.id });
      evidenceId = e!.id;
    }
    await audit(
      tx,
      context,
      "insights.observation_recorded",
      "teacher_observation",
      row!.id,
      {
        concept: scope.concept.id,
        evidence: !!evidenceId,
      },
    );
    return { id: row!.id, evidenceId };
  });
}

export const correctObservationSchema = z.object({
  groupKey: z.string(),
  observationId: z.string(),
  note: text(600, "Keep the observation to 600 characters.").pipe(
    z.string().min(1, "Write what you saw."),
  ),
  context: text(200, "Keep the context to 200 characters.").default(""),
  reason: text(300, "Keep the reason to 300 characters.").pipe(
    z.string().min(3, "Say what was wrong."),
  ),
});

/**
 * Corrects an observation (Phase 69, ADR-0074): a new observation that points at the old one, which is withdrawn
 * with the reason and stays in the history. Evidence made from the old one is withdrawn with it; the correction is a
 * plain observation (record a new result separately if one is due). Only someone who could record it now, in a class
 * they teach or review, may correct it.
 */
export async function correctObservation(
  db: Database,
  context: AccessContext,
  input: z.input<typeof correctObservationSchema>,
): Promise<{ id: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = correctObservationSchema.parse(input);
  if (!idSchema.safeParse(data.observationId).success)
    throw new InsightNotFoundError();
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(obs)
      .where(
        and(eq(obs.tenantId, context.tenantId), eq(obs.id, data.observationId)),
      )
      .for("update");
    if (!old || !old.conceptId) throw new InsightNotFoundError();
    if (old.withdrawnAt)
      throw new InsightInputError(
        "This observation was already withdrawn or corrected.",
      );
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      old.conceptId,
    );
    await childInScope(tx, scope, context.tenantId, old.enrollmentId);
    const withdrawn = {
      withdrawnAt: new Date(),
      withdrawnByUserId: context.userId,
      withdrawReason: `Corrected: ${data.reason}`.slice(0, 300),
    };
    await tx
      .update(obs)
      .set(withdrawn)
      .where(and(eq(obs.tenantId, context.tenantId), eq(obs.id, old.id)));
    await tx
      .update(ev)
      .set(withdrawn)
      .where(
        and(
          eq(ev.tenantId, context.tenantId),
          eq(ev.observationId, old.id),
          sql`${ev.withdrawnAt} is null`,
        ),
      );
    const [row] = await tx
      .insert(obs)
      .values({
        tenantId: context.tenantId,
        studentId: old.studentId,
        enrollmentId: old.enrollmentId,
        conceptId: old.conceptId,
        observedOn: old.observedOn,
        note: data.note,
        context: data.context,
        correctsObservationId: old.id,
        writtenByUserId: context.userId,
      })
      .returning({ id: obs.id });
    await audit(
      tx,
      context,
      "insights.observation_corrected",
      "teacher_observation",
      row!.id,
      { corrects: old.id },
    );
    return { id: row!.id };
  });
}

export const checkSchema = z.object({
  groupKey: z.string(),
  conceptId: z.string(),
  enrollmentId: z.string(),
  kind: z.enum(
    ["explanation_check", "application_check"],
    "Choose the kind of check.",
  ),
  result: resultSchema,
  note: noteSchema.default(""),
});

/** A check the teacher did in class (asked the child to explain or apply the concept) and rated. */
export async function recordCheck(
  db: Database,
  context: AccessContext,
  input: z.input<typeof checkSchema>,
): Promise<{ id: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = checkSchema.parse(input);
  return db.transaction(async (tx) => {
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      data.conceptId,
    );
    const child = await childInScope(
      tx,
      scope,
      context.tenantId,
      data.enrollmentId,
    );
    const [row] = await tx
      .insert(ev)
      .values({
        tenantId: context.tenantId,
        studentId: child.studentId,
        enrollmentId: child.enrollmentId,
        conceptId: scope.concept.id,
        evidenceType: data.kind,
        result: data.result,
        note: data.note,
        recordedByUserId: context.userId,
      })
      .returning({ id: ev.id });
    await audit(
      tx,
      context,
      "insights.check_recorded",
      "assessment_evidence",
      row!.id,
      {
        kind: data.kind,
        result: data.result,
      },
    );
    return row!;
  });
}

/** An open answer handed in on this concept by a child of this class, still waiting for the teacher. */
async function loadOpenAnswer(
  db: DbExecutor,
  scope: InsightScope,
  tenantId: string,
  attemptId: string,
  questionIndex: number,
) {
  if (
    !idSchema.safeParse(attemptId).success ||
    !Number.isInteger(questionIndex)
  )
    throw new InsightNotFoundError();
  const children = await insightRoster(
    db,
    tenantId,
    scope.group,
    scope.branchProgramId,
  );
  const answers = await openAnswersOf(db, tenantId, scope.concept.id, children);
  const found = answers.find(
    (a) => a.attemptId === attemptId && a.questionIndex === questionIndex,
  );
  if (!found) throw new InsightNotFoundError();
  return {
    answer: found,
    child: children.find((c) => c.enrollmentId === found.enrollmentId)!,
  };
}

export const rateSchema = z.object({
  groupKey: z.string(),
  conceptId: z.string(),
  attemptId: z.string(),
  questionIndex: z.coerce.number().int().min(0).max(19),
  kind: z.enum(["explanation_check", "application_check"]).optional(),
  result: resultSchema,
  note: noteSchema.default(""),
});

/**
 * The teacher's rating of one open answer from practice: this, and only this, becomes evidence (an AI suggestion
 * never is). A worked problem counts as an application check, other open answers as an explanation check.
 */
export async function rateOpenAnswer(
  db: Database,
  context: AccessContext,
  input: z.input<typeof rateSchema>,
): Promise<{ id: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = rateSchema.parse(input);
  return db.transaction(async (tx) => {
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      data.conceptId,
    );
    const { answer, child } = await loadOpenAnswer(
      tx,
      scope,
      context.tenantId,
      data.attemptId,
      data.questionIndex,
    );
    const kind =
      data.kind ??
      (answer.questionType === "worked_problem"
        ? "application_check"
        : "explanation_check");
    const [row] = await tx
      .insert(ev)
      .values({
        tenantId: context.tenantId,
        studentId: child.studentId,
        enrollmentId: child.enrollmentId,
        conceptId: scope.concept.id,
        evidenceType: kind,
        result: data.result,
        attemptId: answer.attemptId,
        questionIndex: answer.questionIndex,
        note: data.note,
        recordedByUserId: context.userId,
      })
      .returning({ id: ev.id });
    await audit(
      tx,
      context,
      "insights.answer_rated",
      "assessment_evidence",
      row!.id,
      {
        kind,
        result: data.result,
        suggested: answer.suggestion?.result ?? null,
      },
    );
    return row!;
  });
}

/**
 * Asks AI to suggest a rating of one open answer. The request holds only the concept, the question, the reviewed
 * expected answer and rubric, and the answer with the class's names, numbers and emails taken out. The suggestion is
 * stored for staff to see next to the answer; it is not evidence. Needs `education.ai` and budget left.
 */
export async function suggestRating(
  db: Database,
  context: AccessContext,
  input: {
    groupKey: string;
    conceptId: string;
    attemptId: string;
    questionIndex: number;
  },
  provider?: TextProvider,
): Promise<{ result: EvidenceResult; reason: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  await assertFeature(db, context.tenantId, "education.ai");
  const scope = await writableScope(
    db,
    context,
    input.groupKey,
    input.conceptId,
  );
  const { answer } = await loadOpenAnswer(
    db,
    scope,
    context.tenantId,
    input.attemptId,
    input.questionIndex,
  );
  const children = await insightRoster(
    db,
    context.tenantId,
    scope.group,
    scope.branchProgramId,
  );
  const reply = await runEducationModel(
    db,
    context,
    "suggest_rating",
    ratingRequest({
      conceptTitle: scope.concept.title,
      prompt: answer.prompt,
      expected: answer.expected,
      rubric: answer.rubric,
      answer: redactNote(
        answer.answer,
        children.map((c) => c.fullName),
      ),
    }),
    provider,
  );
  const parsed = parseRating(reply);
  if (!parsed)
    throw new InsightStateError(
      "AI could not suggest a rating for this answer. Read it and rate it yourself.",
    );
  await db.transaction(async (tx) => {
    await tx
      .insert(rs)
      .values({
        tenantId: context.tenantId,
        attemptId: answer.attemptId,
        questionIndex: answer.questionIndex,
        suggestedResult: parsed.rating,
        reason: parsed.reason,
        askedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [rs.tenantId, rs.attemptId, rs.questionIndex],
        set: {
          suggestedResult: parsed.rating,
          reason: parsed.reason,
          askedByUserId: context.userId,
        },
      });
    await audit(
      tx,
      context,
      "insights.rating_suggested",
      "student_attempt",
      answer.attemptId,
      {
        question: answer.questionIndex,
      },
    );
  });
  return { result: parsed.rating, reason: parsed.reason };
}

/** Withdraws one piece of evidence with a reason; it then no longer counts. The row stays. */
export async function withdrawEvidence(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; evidenceId: string; reason: string },
): Promise<void> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const reason = text(300, "Keep the reason to 300 characters.")
    .pipe(z.string().min(3, "Say why it is withdrawn."))
    .parse(input.reason);
  if (!idSchema.safeParse(input.evidenceId).success)
    throw new InsightNotFoundError();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: ev.id,
        conceptId: ev.conceptId,
        enrollmentId: ev.enrollmentId,
        observationId: ev.observationId,
        withdrawnAt: ev.withdrawnAt,
      })
      .from(ev)
      .where(
        and(eq(ev.tenantId, context.tenantId), eq(ev.id, input.evidenceId)),
      )
      .for("update");
    if (!row) throw new InsightNotFoundError();
    const scope = await writableScope(
      tx,
      context,
      input.groupKey,
      row.conceptId,
    );
    await childInScope(tx, scope, context.tenantId, row.enrollmentId);
    if (row.withdrawnAt) return;
    const values = {
      withdrawnAt: new Date(),
      withdrawnByUserId: context.userId,
      withdrawReason: reason,
    };
    await tx
      .update(ev)
      .set(values)
      .where(and(eq(ev.tenantId, context.tenantId), eq(ev.id, row.id)));
    if (row.observationId)
      await tx
        .update(obs)
        .set(values)
        .where(
          and(
            eq(obs.tenantId, context.tenantId),
            eq(obs.id, row.observationId),
            sql`${obs.withdrawnAt} is null`,
          ),
        );
    await audit(
      tx,
      context,
      "insights.evidence_withdrawn",
      "assessment_evidence",
      row.id,
      {},
    );
  });
}

// ====================================================================
// Delayed retention checks
// ====================================================================

/**
 * Background job: for institutes with insights on, a retention check becomes due a set number of days after a concept
 * was first taught to a class or batch (from confirmed lesson records). One check per concept and group, ever. Only
 * concepts taught recently are considered, so switching the feature on does not flood teachers with old checks.
 */
export async function scheduleRetentionChecks(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const result = await db.execute<{ id: string }>(sql`
    with on_institutes as (
      select f.tenant_id, coalesce(s.retention_check_days, ${DEFAULT_RETENTION_DAYS}) as days,
        (${now.toISOString()}::timestamptz at time zone coalesce(ts.timezone, 'UTC'))::date as today
      from institute_feature_flags f
      left join insight_settings s on s.tenant_id = f.tenant_id
      left join tenant_settings ts on ts.tenant_id = f.tenant_id
      where f.key = 'education.insights' and f.enabled
    ), firsts as (
      select r.tenant_id, x.concept_id, r.section_id, r.batch_id, r.branch_id, min(r.taught_on) as first_taught
      from lesson_concepts x
      join lesson_records r on r.tenant_id = x.tenant_id and r.id = x.record_id and r.version = x.record_version
      join on_institutes i on i.tenant_id = r.tenant_id
      where x.concept_id is not null and x.review_status = 'accepted' and r.status <> 'draft'
      group by r.tenant_id, x.concept_id, r.section_id, r.batch_id, r.branch_id
    )
    insert into retention_checks (tenant_id, concept_id, section_id, batch_id, branch_id, first_taught_on, due_on)
    select f.tenant_id, f.concept_id, f.section_id, f.batch_id, f.branch_id, f.first_taught, f.first_taught + i.days
    from firsts f join on_institutes i on i.tenant_id = f.tenant_id
    where f.first_taught + i.days <= i.today and f.first_taught >= i.today - (i.days + 30)
    on conflict do nothing
    returning id`);
  return result.rows.length;
}

export const retentionEntrySchema = z.object({
  groupKey: z.string(),
  checkId: z.string(),
  results: z
    .array(
      z.object({
        enrollmentId: z.string(),
        result: z.union([resultSchema, z.literal("")]),
      }),
    )
    .max(200),
});

/**
 * The teacher's results of a due retention check, one per child (a blank is a child not checked). The check is closed
 * as done in the same transaction; at least one child must have a result.
 */
export async function recordRetentionCheck(
  db: Database,
  context: AccessContext,
  input: z.input<typeof retentionEntrySchema>,
): Promise<{ recorded: number }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = retentionEntrySchema.parse(input);
  if (!idSchema.safeParse(data.checkId).success)
    throw new InsightNotFoundError();
  return db.transaction(async (tx) => {
    const [check] = await tx
      .select()
      .from(rc)
      .where(and(eq(rc.tenantId, context.tenantId), eq(rc.id, data.checkId)))
      .for("update");
    if (!check) throw new InsightNotFoundError();
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      check.conceptId,
    );
    const sameGroup =
      "sectionId" in scope.group
        ? check.sectionId === scope.group.sectionId
        : check.batchId === scope.group.batchId;
    if (!sameGroup) throw new InsightNotFoundError();
    if (check.status !== "due")
      throw new InsightStateError("This check is already closed.");
    const children = new Map(
      (
        await insightRoster(
          tx,
          context.tenantId,
          scope.group,
          scope.branchProgramId,
        )
      ).map((c) => [c.enrollmentId, c]),
    );
    let recorded = 0;
    for (const r of data.results) {
      if (!r.result) continue;
      const child = children.get(r.enrollmentId);
      if (!child) throw new InsightNotFoundError();
      await tx.insert(ev).values({
        tenantId: context.tenantId,
        studentId: child.studentId,
        enrollmentId: child.enrollmentId,
        conceptId: check.conceptId,
        evidenceType: "delayed_retention",
        result: r.result,
        retentionCheckId: check.id,
        recordedByUserId: context.userId,
      });
      recorded += 1;
    }
    if (!recorded)
      throw new InsightInputError("Choose a result for at least one child.");
    await tx
      .update(rc)
      .set({
        status: "done",
        closedAt: new Date(),
        closedByUserId: context.userId,
      })
      .where(and(eq(rc.tenantId, context.tenantId), eq(rc.id, check.id)));
    await audit(
      tx,
      context,
      "insights.retention_recorded",
      "retention_check",
      check.id,
      {
        recorded,
      },
    );
    return { recorded };
  });
}

/** Closes a due retention check without results (not needed this time). */
export async function cancelRetentionCheck(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; checkId: string },
): Promise<void> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  if (!idSchema.safeParse(input.checkId).success)
    throw new InsightNotFoundError();
  await db.transaction(async (tx) => {
    const [check] = await tx
      .select()
      .from(rc)
      .where(and(eq(rc.tenantId, context.tenantId), eq(rc.id, input.checkId)))
      .for("update");
    if (!check) throw new InsightNotFoundError();
    const scope = await writableScope(
      tx,
      context,
      input.groupKey,
      check.conceptId,
    );
    const sameGroup =
      "sectionId" in scope.group
        ? check.sectionId === scope.group.sectionId
        : check.batchId === scope.group.batchId;
    if (!sameGroup) throw new InsightNotFoundError();
    if (check.status !== "due") return;
    await tx
      .update(rc)
      .set({
        status: "cancelled",
        closedAt: new Date(),
        closedByUserId: context.userId,
      })
      .where(and(eq(rc.tenantId, context.tenantId), eq(rc.id, check.id)));
    await audit(
      tx,
      context,
      "insights.retention_cancelled",
      "retention_check",
      check.id,
      {},
    );
  });
}

/** Due retention checks in the classes and batches this person may use (for the insights home page). */
export async function listDueRetentionChecks(
  db: Database,
  context: AccessContext,
): Promise<
  (RetentionCheckView & {
    groupKey: string;
    groupLabel: string;
    conceptId: string;
    conceptTitle: string;
  })[]
> {
  if (!can(context, "insights.read")) return [];
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return [];
  const rows = await db
    .select()
    .from(rc)
    .where(and(eq(rc.tenantId, context.tenantId), eq(rc.status, "due")))
    .orderBy(rc.dueOn)
    .limit(200);
  const out = [];
  for (const r of rows) {
    const key = timetableGroupKey(
      r.sectionId ? { sectionId: r.sectionId } : { batchId: r.batchId! },
    );
    const scope = await loadInsightScope(db, context, key, r.conceptId);
    if (!scope) continue;
    out.push({
      id: r.id,
      firstTaughtOn: r.firstTaughtOn,
      dueOn: r.dueOn,
      status: r.status,
      recorded: 0,
      groupKey: scope.groupKey,
      groupLabel: scope.groupLabel,
      conceptId: scope.concept.id,
      conceptTitle: scope.concept.title,
    });
  }
  return out;
}

// ====================================================================
// Common mistakes and next steps: proposed by rules, decided by a teacher
// ====================================================================

const ACTION_TEXT: Record<
  RecommendationAction,
  (concept: string, n: number) => string
> = {
  reteach: (c) =>
    `Reteach “${c}” to the whole class, starting from the common mistakes below.`,
  small_group: (c, n) => `Work with a small group of ${n} children on “${c}”.`,
  extra_practice: (c) =>
    `Give this child extra practice on “${c}”, then check again.`,
  check_again: (c) => `Check “${c}” again in a few days.`,
};

export type ProposalResult = { mistakes: number; steps: number };

/**
 * Looks at the evidence of one class or batch on one concept and proposes, by fixed rules, common mistakes (an answer
 * not right yet that at least two children gave to the same question) and next steps (extra practice for a child who
 * may need help, a small group when two or more may, reteaching when at least half of the children with enough
 * evidence may). Nothing is proposed below the minimum evidence. A pattern or step that was ever decided — dismissed
 * included — is never proposed again. Proposals reach no student or parent.
 */
export async function proposeInsights(
  db: Database,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<ProposalResult> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const page = await getConceptInsight(db, context, groupKey, conceptId);
  if (!page) throw new InsightNotFoundError();
  const result: ProposalResult = { mistakes: 0, steps: 0 };
  if (!page.enoughEvidence) return result;
  const { scope } = page;
  const t = context.tenantId;
  return db.transaction(async (tx) => {
    for (const m of page.mistakes) {
      const [row] = await tx
        .insert(ms)
        .values({
          tenantId: t,
          conceptId: scope.concept.id,
          ...groupColumns(scope.group),
          activityId: m.activityId,
          questionIndex: m.questionIndex,
          patternKey: m.answer,
          pattern: mistakePattern({
            children: m.children,
            answer: m.answer,
            prompt: m.prompt,
          }),
          supportingCount: m.children,
          source: "system",
          reviewStatus: "proposed",
        })
        .onConflictDoNothing()
        .returning({ id: ms.id });
      if (row) result.mistakes += 1;
    }
    const enough = page.children.filter(
      (c) => c.judgement.state !== "not_enough",
    );
    const help = page.mayNeedHelp;
    const proposals: {
      action: RecommendationAction;
      enrollmentId: string | null;
      text: string;
      evidence: string[];
    }[] = [];
    for (const c of help)
      proposals.push({
        action: "extra_practice",
        enrollmentId: c.enrollmentId,
        text: ACTION_TEXT.extra_practice(scope.concept.title, 1),
        evidence: c.judgement.basis.map((b) => b.id),
      });
    const basis = help
      .flatMap((c) => c.judgement.basis.map((b) => b.id))
      .slice(0, 50);
    if (help.length >= 2)
      proposals.push({
        action: "small_group",
        enrollmentId: null,
        text: ACTION_TEXT.small_group(scope.concept.title, help.length),
        evidence: basis,
      });
    if (enough.length >= 3 && help.length * 2 >= enough.length)
      proposals.push({
        action: "reteach",
        enrollmentId: null,
        text: ACTION_TEXT.reteach(scope.concept.title, help.length),
        evidence: basis,
      });
    for (const p of proposals) {
      const key = [
        p.action,
        scope.concept.id,
        scope.groupKey,
        p.enrollmentId ?? "all",
      ].join(":");
      const [row] = await tx
        .insert(lr)
        .values({
          tenantId: t,
          conceptId: scope.concept.id,
          ...groupColumns(scope.group),
          enrollmentId: p.enrollmentId,
          action: p.action,
          suggestedText: p.text,
          evidenceIds: p.evidence,
          source: "system",
          proposalKey: key,
        })
        .onConflictDoNothing()
        .returning({ id: lr.id });
      if (row) result.steps += 1;
    }
    await audit(tx, context, "insights.proposed", "concept", scope.concept.id, {
      group: scope.groupKey,
      ...result,
    });
    return result;
  });
}

export const decisionSchema = z.object({
  groupKey: z.string(),
  id: z.string(),
  decision: z.enum(["accept", "edit", "dismiss"], "Choose what to do."),
  text: z.string().default(""),
});

/** Accept, reword or dismiss a proposed next step. A decision is final; the database refuses a second one. */
export async function decideRecommendation(
  db: Database,
  context: AccessContext,
  input: z.input<typeof decisionSchema>,
): Promise<void> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = decisionSchema.parse(input);
  if (!idSchema.safeParse(data.id).success) throw new InsightNotFoundError();
  const finalText =
    data.decision === "edit"
      ? text(400, "Keep the next step to 400 characters.")
          .pipe(z.string().min(3, "Write the next step."))
          .parse(data.text)
      : null;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: lr.id,
        conceptId: lr.conceptId,
        status: lr.status,
        sectionId: lr.sectionId,
        batchId: lr.batchId,
      })
      .from(lr)
      .where(and(eq(lr.tenantId, context.tenantId), eq(lr.id, data.id)))
      .for("update");
    if (!row) throw new InsightNotFoundError();
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      row.conceptId,
    );
    if (
      "sectionId" in scope.group
        ? row.sectionId !== scope.group.sectionId
        : row.batchId !== scope.group.batchId
    )
      throw new InsightNotFoundError();
    if (row.status !== "proposed")
      throw new InsightStateError("This next step was already decided.");
    const status: RecommendationStatus =
      data.decision === "accept"
        ? "accepted"
        : data.decision === "edit"
          ? "edited"
          : "dismissed";
    await tx
      .update(lr)
      .set({
        status,
        finalText,
        reviewedAt: new Date(),
        reviewedByUserId: context.userId,
      })
      .where(and(eq(lr.tenantId, context.tenantId), eq(lr.id, row.id)));
    await audit(
      tx,
      context,
      `insights.step_${status}`,
      "learning_recommendation",
      row.id,
      {},
    );
  });
}

export const ownStepSchema = z.object({
  groupKey: z.string(),
  conceptId: z.string(),
  enrollmentId: z.string().default(""),
  action: z.enum(
    ["reteach", "small_group", "extra_practice", "check_again"],
    "Choose the kind of step.",
  ),
  text: text(400, "Keep the next step to 400 characters.").pipe(
    z.string().min(3, "Write the next step."),
  ),
});

/** A next step the teacher writes themselves: it is their decision, so it is saved as accepted. */
export async function writeRecommendation(
  db: Database,
  context: AccessContext,
  input: z.input<typeof ownStepSchema>,
): Promise<{ id: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = ownStepSchema.parse(input);
  return db.transaction(async (tx) => {
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      data.conceptId,
    );
    const child = data.enrollmentId
      ? await childInScope(tx, scope, context.tenantId, data.enrollmentId)
      : null;
    const now = new Date();
    const [row] = await tx
      .insert(lr)
      .values({
        tenantId: context.tenantId,
        conceptId: scope.concept.id,
        ...groupColumns(scope.group),
        enrollmentId: child?.enrollmentId ?? null,
        action: data.action,
        suggestedText: data.text,
        evidenceIds: [],
        source: "teacher",
        status: "accepted",
        proposalKey: `teacher:${crypto.randomUUID()}`,
        createdByUserId: context.userId,
        reviewedByUserId: context.userId,
        reviewedAt: now,
      })
      .returning({ id: lr.id });
    await audit(
      tx,
      context,
      "insights.step_written",
      "learning_recommendation",
      row!.id,
      {
        action: data.action,
      },
    );
    return row!;
  });
}

export const summaryDecisionSchema = z.object({
  groupKey: z.string(),
  id: z.string(),
  decision: z.enum(["confirm", "dismiss"], "Choose what to do."),
  pattern: z.string().default(""),
});

/** Confirm (and optionally reword) or dismiss a proposed common mistake. Final once decided. */
export async function decideMisconception(
  db: Database,
  context: AccessContext,
  input: z.input<typeof summaryDecisionSchema>,
): Promise<void> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const data = summaryDecisionSchema.parse(input);
  if (!idSchema.safeParse(data.id).success) throw new InsightNotFoundError();
  const reworded = text(300, "Keep it to 300 characters.").parse(data.pattern);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: ms.id,
        conceptId: ms.conceptId,
        status: ms.reviewStatus,
        pattern: ms.pattern,
        sectionId: ms.sectionId,
        batchId: ms.batchId,
      })
      .from(ms)
      .where(and(eq(ms.tenantId, context.tenantId), eq(ms.id, data.id)))
      .for("update");
    if (!row) throw new InsightNotFoundError();
    const scope = await writableScope(
      tx,
      context,
      data.groupKey,
      row.conceptId,
    );
    if (
      "sectionId" in scope.group
        ? row.sectionId !== scope.group.sectionId
        : row.batchId !== scope.group.batchId
    )
      throw new InsightNotFoundError();
    if (row.status !== "proposed")
      throw new InsightStateError("This was already decided.");
    const status: SummaryStatus =
      data.decision === "confirm" ? "confirmed" : "dismissed";
    await tx
      .update(ms)
      .set({
        reviewStatus: status,
        pattern: status === "confirmed" && reworded ? reworded : row.pattern,
        reviewedAt: new Date(),
        reviewedByUserId: context.userId,
      })
      .where(and(eq(ms.tenantId, context.tenantId), eq(ms.id, row.id)));
    await audit(
      tx,
      context,
      `insights.mistake_${status}`,
      "misconception_summary",
      row.id,
      {},
    );
  });
}

/** A common mistake the teacher noticed themselves (confirmed at once). */
export async function writeMisconception(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; conceptId: string; pattern: string },
): Promise<{ id: string }> {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, FLAG);
  const pattern = text(300, "Keep it to 300 characters.")
    .pipe(z.string().min(3, "Describe the mistake."))
    .parse(input.pattern);
  return db.transaction(async (tx) => {
    const scope = await writableScope(
      tx,
      context,
      input.groupKey,
      input.conceptId,
    );
    const id = crypto.randomUUID();
    const now = new Date();
    const [row] = await tx
      .insert(ms)
      .values({
        id,
        tenantId: context.tenantId,
        conceptId: scope.concept.id,
        ...groupColumns(scope.group),
        patternKey: `teacher:${id}`,
        pattern,
        supportingCount: 0,
        source: "teacher",
        reviewStatus: "confirmed",
        createdByUserId: context.userId,
        reviewedByUserId: context.userId,
        reviewedAt: now,
      })
      .returning({ id: ms.id });
    await audit(
      tx,
      context,
      "insights.mistake_written",
      "misconception_summary",
      row!.id,
      {},
    );
    return row!;
  });
}

// ====================================================================
// Summaries for the assistant
// ====================================================================

export type GroupConceptSummary = {
  conceptId: string;
  conceptTitle: string;
  subjectName: string;
  evidence: number;
  enoughEvidence: boolean;
  mayNeedHelp: number;
  checksDue: number;
};

/** Per concept of one class or batch: evidence counts and how many children may need help (never who, never why). */
export async function summariseGroupConcepts(
  db: Database,
  context: AccessContext,
  groupKey: string,
): Promise<GroupConceptSummary[]> {
  const choices = (await listInsightChoices(db, context)).filter(
    (c) => c.groupKey === groupKey,
  );
  const out: GroupConceptSummary[] = [];
  for (const c of choices.slice(0, 20)) {
    const page = await getConceptInsight(db, context, groupKey, c.conceptId);
    if (!page) continue;
    out.push({
      conceptId: c.conceptId,
      conceptTitle: c.conceptTitle,
      subjectName: c.subjectName,
      evidence: page.totalEvidence,
      enoughEvidence: page.enoughEvidence,
      mayNeedHelp: page.mayNeedHelp.length,
      checksDue: page.retentionChecks.filter((r) => r.status === "due").length,
    });
  }
  return out;
}

/** The enrollments of a student that this person may look at (for the assistant's student question). */
export async function studentEnrollmentIds(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<string[]> {
  if (!idSchema.safeParse(studentId).success) return [];
  const rows = await db
    .select({ id: schema.studentEnrollments.id })
    .from(schema.studentEnrollments)
    .where(
      and(
        eq(schema.studentEnrollments.tenantId, context.tenantId),
        eq(schema.studentEnrollments.studentId, studentId),
        eq(schema.studentEnrollments.status, "active"),
      ),
    );
  return rows.map((r) => r.id);
}
