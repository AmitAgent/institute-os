import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  OTHER_EXPLANATIONS,
  SUPPORT_STEP_KINDS,
  type OtherExplanation,
  type SuggestionDirection,
  type SuggestionOutcome,
  type SuggestionStatus,
  type SupportPathStatus,
  type SupportStepKind,
} from "@/lib/db/schema/support-paths";
import type { TextProvider } from "@/integrations/ai-providers";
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
import { editableConcept } from "./activities";
import { extractJson, runEducationModel } from "./ai";
import {
  insightRoster,
  loadInsightScope,
  loadInsightSettings,
} from "./insights";
import { judge } from "./insights-rules";

/**
 * Adaptive support suggestions (Phase 71, ADR-0076).
 *
 * - Paths: `activities.manage` writes a path of steps for a concept, each pointing at an approved activity of the
 *   concept or a reviewed prerequisite, and reviews it; a reviewed path is frozen (start a new one to change it).
 * - Suggestions: from a student's recorded evidence on the concept (the Phase 63 judgement), one step is proposed,
 *   with its evidence, its reasoning and the other explanations a teacher should rule out (language, wording, access,
 *   task design). Support when the evidence says "may need help" or "mixed"; a challenge (the unfamiliar application)
 *   when it says "understood": a student is never kept at an easier level by the system.
 * - The teacher (`insights.record`) accepts, edits (picks another step) or rejects; only accepted or edited
 *   suggestions reach the student. Later evidence records whether it helped.
 * - AI only drafts the teacher's guidance for a path's steps, from the concept alone: no student data is sent. With AI
 *   off or over budget the path, its steps and the template library work as before.
 * - This module never writes marks, results, promotion, placement or discipline (tested).
 */
export const SUPPORT_FLAG = "education.support" as const;

const sp = schema.supportPaths;
const st = schema.supportPathSteps;
const sg = schema.supportSuggestions;
const act = schema.learningActivities;
const ev = schema.assessmentEvidence;
const co = schema.concepts;
const idSchema = z.uuid();

export class SupportError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "SupportError";
  }
}

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  type: string,
  id: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: type,
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });

// ---------------------------------------------------------------- paths

export type PathStepView = {
  id: string;
  position: number;
  kind: SupportStepKind;
  activityId: string;
  activityTitle: string;
  activityConcept: string;
  guidance: string;
  guidanceFromAi: boolean;
};

export type PathView = {
  id: string;
  conceptId: string;
  conceptTitle: string;
  status: SupportPathStatus;
  steps: PathStepView[];
  /** Approved or published activities a step may point at (the concept's and its reviewed prerequisites'). */
  activityChoices: { id: string; title: string; conceptTitle: string }[];
};

/** Concepts with a live path, for the list page. */
export async function listSupportPaths(
  db: Database,
  context: AccessContext,
): Promise<
  {
    id: string;
    conceptId: string;
    conceptTitle: string;
    status: SupportPathStatus;
    steps: number;
  }[]
> {
  if (!can(context, "activities.manage") && !can(context, "insights.record"))
    return [];
  if (!(await isFeatureEnabled(db, context.tenantId, SUPPORT_FLAG))) return [];
  return db
    .select({
      id: sp.id,
      conceptId: sp.conceptId,
      conceptTitle: co.title,
      status: sp.status,
      steps: sql<number>`(select count(*)::int from support_path_steps s where s.tenant_id = ${sp.tenantId} and s.path_id = ${sp.id})`,
    })
    .from(sp)
    .innerJoin(co, and(eq(co.tenantId, sp.tenantId), eq(co.id, sp.conceptId)))
    .where(
      and(eq(sp.tenantId, context.tenantId), sql`${sp.status} <> 'archived'`),
    )
    .orderBy(asc(co.title));
}

export async function startSupportPath(
  db: Database,
  context: AccessContext,
  conceptId: string,
): Promise<{ id: string }> {
  await assertFeature(db, context.tenantId, SUPPORT_FLAG);
  if (!idSchema.safeParse(conceptId).success)
    throw new SupportError("Choose a concept.");
  const concept = await editableConcept(db, context, conceptId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(sp)
      .values({
        tenantId: context.tenantId,
        conceptId: concept.id,
        createdByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: sp.id });
    if (!row)
      throw new SupportError(
        "This concept already has a path. Archive it to start a new one.",
        "state",
      );
    await audit(tx, context, "support_path.started", "support_path", row.id, {
      concept: concept.id,
    });
    return { id: row.id };
  });
}

async function activityChoices(
  db: DbExecutor,
  tenantId: string,
  conceptId: string,
) {
  return db
    .select({ id: act.id, title: act.title, conceptTitle: co.title })
    .from(act)
    .innerJoin(co, and(eq(co.tenantId, act.tenantId), eq(co.id, act.conceptId)))
    .where(
      and(
        eq(act.tenantId, tenantId),
        inArray(act.status, ["teacher_approved", "published"]),
        or(
          eq(act.conceptId, conceptId),
          sql`${act.conceptId} in (select prerequisite_concept_id from concept_prerequisites
            where tenant_id = ${tenantId} and concept_id = ${conceptId} and status = 'reviewed')`,
        ),
      ),
    )
    .orderBy(asc(co.title), asc(act.title));
}

async function loadPath(db: DbExecutor, tenantId: string, pathId: string) {
  if (!idSchema.safeParse(pathId).success) return null;
  const [row] = await db
    .select()
    .from(sp)
    .where(and(eq(sp.tenantId, tenantId), eq(sp.id, pathId)));
  return row ?? null;
}

async function pathSteps(
  db: DbExecutor,
  tenantId: string,
  pathId: string,
): Promise<PathStepView[]> {
  return db
    .select({
      id: st.id,
      position: st.position,
      kind: st.kind,
      activityId: st.activityId,
      activityTitle: act.title,
      activityConcept: co.title,
      guidance: st.guidance,
      guidanceFromAi: st.guidanceFromAi,
    })
    .from(st)
    .innerJoin(
      act,
      and(eq(act.tenantId, st.tenantId), eq(act.id, st.activityId)),
    )
    .innerJoin(co, and(eq(co.tenantId, act.tenantId), eq(co.id, act.conceptId)))
    .where(and(eq(st.tenantId, tenantId), eq(st.pathId, pathId)))
    .orderBy(asc(st.position));
}

/** A path with its steps; anyone who may read activities or record insights sees it (the steps and template library are the non-AI fallback). */
export async function getSupportPath(
  db: Database,
  context: AccessContext,
  pathId: string,
): Promise<PathView | null> {
  if (!can(context, "activities.manage") && !can(context, "insights.record"))
    return null;
  if (!(await isFeatureEnabled(db, context.tenantId, SUPPORT_FLAG)))
    return null;
  const path = await loadPath(db, context.tenantId, pathId);
  if (!path) return null;
  const [concept] = await db
    .select({ title: co.title })
    .from(co)
    .where(and(eq(co.tenantId, context.tenantId), eq(co.id, path.conceptId)));
  return {
    id: path.id,
    conceptId: path.conceptId,
    conceptTitle: concept!.title,
    status: path.status,
    steps: await pathSteps(db, context.tenantId, path.id),
    activityChoices: await activityChoices(
      db,
      context.tenantId,
      path.conceptId,
    ),
  };
}

async function draftPath(db: Database, context: AccessContext, pathId: string) {
  await assertFeature(db, context.tenantId, SUPPORT_FLAG);
  const path = await loadPath(db, context.tenantId, pathId);
  if (!path) throw new SupportError("Not found.", "not_found");
  await editableConcept(db, context, path.conceptId);
  if (path.status !== "draft")
    throw new SupportError(
      "A reviewed path is not changed; archive it and start a new one.",
      "state",
    );
  return path;
}

export const stepSchema = z.object({
  pathId: z.string(),
  kind: z.enum(SUPPORT_STEP_KINDS),
  activityId: z.uuid("Choose an activity."),
  guidance: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(400, "Keep the guidance to 400 characters."))
    .default(""),
});

/** Adds a step at the end of a draft path. */
export async function addSupportStep(
  db: Database,
  context: AccessContext,
  input: z.input<typeof stepSchema>,
): Promise<{ id: string }> {
  const data = stepSchema.parse(input);
  const path = await draftPath(db, context, data.pathId);
  const choices = await activityChoices(db, context.tenantId, path.conceptId);
  if (!choices.some((c) => c.id === data.activityId))
    throw new SupportError(
      "Choose an approved activity of this concept or one of its prerequisites.",
    );
  return db.transaction(async (tx) => {
    const [{ next }] = (
      await tx.execute<{ next: number }>(
        sql`select coalesce(max(position), 0) + 1 as next from support_path_steps where tenant_id = ${context.tenantId} and path_id = ${path.id}`,
      )
    ).rows as [{ next: number }];
    if (next > 10) throw new SupportError("A path has at most 10 steps.");
    const [row] = await tx
      .insert(st)
      .values({
        tenantId: context.tenantId,
        pathId: path.id,
        position: next,
        kind: data.kind,
        activityId: data.activityId,
        guidance: data.guidance,
      })
      .returning({ id: st.id });
    await audit(
      tx,
      context,
      "support_path.step_added",
      "support_path",
      path.id,
      {
        kind: data.kind,
        position: next,
      },
    );
    return { id: row!.id };
  });
}

export async function removeSupportStep(
  db: Database,
  context: AccessContext,
  input: { pathId: string; stepId: string },
): Promise<void> {
  const path = await draftPath(db, context, input.pathId);
  if (!idSchema.safeParse(input.stepId).success)
    throw new SupportError("Not found.", "not_found");
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(st)
      .where(
        and(
          eq(st.tenantId, context.tenantId),
          eq(st.pathId, path.id),
          eq(st.id, input.stepId),
        ),
      )
      .returning({ position: st.position });
    if (!removed.length) throw new SupportError("Not found.", "not_found");
    // Close the gap: shift later steps up one by one (positions stay unique).
    const later = await tx
      .select({ id: st.id, position: st.position })
      .from(st)
      .where(
        and(
          eq(st.tenantId, context.tenantId),
          eq(st.pathId, path.id),
          gt(st.position, removed[0]!.position),
        ),
      )
      .orderBy(asc(st.position));
    for (const s of later)
      await tx
        .update(st)
        .set({ position: s.position - 1 })
        .where(and(eq(st.tenantId, context.tenantId), eq(st.id, s.id)));
    await audit(
      tx,
      context,
      "support_path.step_removed",
      "support_path",
      path.id,
    );
  });
}

export async function setStepGuidance(
  db: Database,
  context: AccessContext,
  input: { pathId: string; stepId: string; guidance: string },
): Promise<void> {
  const path = await draftPath(db, context, input.pathId);
  const guidance = z.string().trim().max(400).parse(input.guidance);
  if (!idSchema.safeParse(input.stepId).success)
    throw new SupportError("Not found.", "not_found");
  await db
    .update(st)
    .set({ guidance, guidanceFromAi: false })
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        eq(st.pathId, path.id),
        eq(st.id, input.stepId),
      ),
    );
}

/** Reviews a draft path: from now on it may be suggested, and it no longer changes. */
export async function reviewSupportPath(
  db: Database,
  context: AccessContext,
  pathId: string,
): Promise<void> {
  const path = await draftPath(db, context, pathId);
  const steps = await pathSteps(db, context.tenantId, path.id);
  if (steps.length < 2)
    throw new SupportError("A path needs at least two steps.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(sp)
      .set({
        status: "reviewed",
        reviewedByUserId: context.userId,
        reviewedAt: new Date(),
      })
      .where(
        and(
          eq(sp.tenantId, context.tenantId),
          eq(sp.id, path.id),
          eq(sp.status, "draft"),
        ),
      );
    await audit(tx, context, "support_path.reviewed", "support_path", path.id, {
      steps: steps.length,
    });
  });
}

export async function archiveSupportPath(
  db: Database,
  context: AccessContext,
  pathId: string,
): Promise<void> {
  await assertFeature(db, context.tenantId, SUPPORT_FLAG);
  const path = await loadPath(db, context.tenantId, pathId);
  if (!path) throw new SupportError("Not found.", "not_found");
  await editableConcept(db, context, path.conceptId);
  if (path.status === "archived") return;
  await db.transaction(async (tx) => {
    await tx
      .update(sp)
      .set({
        status: "archived",
        archivedAt: new Date(),
        ...(path.status === "draft"
          ? { reviewedByUserId: context.userId, reviewedAt: new Date() }
          : {}),
      })
      .where(and(eq(sp.tenantId, context.tenantId), eq(sp.id, path.id)));
    await audit(tx, context, "support_path.archived", "support_path", path.id);
  });
}

// ---------------------------------------------------------------- AI guidance (concept only)

const STEP_WORDS: Record<SupportStepKind, string> = {
  check_prerequisite: "check the prerequisite idea first",
  concrete_example: "a concrete or visual example",
  worked_example: "a worked example, step by step",
  similar_less_support: "a similar question with less help",
  unfamiliar_application: "an unfamiliar application, as a challenge",
};

/** The model request: the concept, its reviewed objectives and the step kinds. Never a student, a name or a result. */
export function guidanceRequest(input: {
  conceptTitle: string;
  conceptDescription: string;
  subjectName: string;
  objectives: string[];
  steps: SupportStepKind[];
}) {
  return {
    system:
      'You help a school teacher plan support for one concept. For each numbered step, write one or two short sentences of practical guidance for the teacher (what to show or ask). No praise, no labels about children, no marks. Answer only with JSON: {"steps": ["...", ...]} in the same order.',
    prompt: [
      `Subject: ${input.subjectName}`,
      `Concept: ${input.conceptTitle}${input.conceptDescription ? ` (${input.conceptDescription})` : ""}`,
      input.objectives.length
        ? `Objectives:\n${input.objectives.map((o) => `- ${o}`).join("\n")}`
        : "",
      `Steps:\n${input.steps.map((k, i) => `${i + 1}. ${STEP_WORDS[k]}`).join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    maxOutputTokens: 800,
  };
}

/**
 * Drafts guidance for a draft path's steps with AI. Refused with `EducationAiBudgetError` when AI is off or over
 * budget; the path and its steps are untouched and the teacher writes the guidance by hand.
 */
export async function draftStepGuidance(
  db: Database,
  context: AccessContext,
  pathId: string,
  provider?: TextProvider,
): Promise<{ drafted: number }> {
  await assertFeature(db, context.tenantId, "education.ai");
  const path = await draftPath(db, context, pathId);
  const concept = await editableConcept(db, context, path.conceptId);
  const steps = await pathSteps(db, context.tenantId, path.id);
  if (!steps.length) throw new SupportError("Add steps first.", "state");
  const lo = schema.learningObjectives;
  const objectives = await db
    .select({ statement: lo.statement })
    .from(lo)
    .where(
      and(
        eq(lo.tenantId, context.tenantId),
        eq(lo.conceptId, concept.id),
        eq(lo.status, "reviewed"),
      ),
    )
    .orderBy(asc(lo.sortOrder))
    .limit(8);
  const answer = await runEducationModel(
    db,
    context,
    "support_guidance",
    guidanceRequest({
      conceptTitle: concept.title,
      conceptDescription: concept.description,
      subjectName: concept.subjectName,
      objectives: objectives.map((o) => o.statement),
      steps: steps.map((s) => s.kind),
    }),
    provider,
  );
  const parsed = z
    .object({ steps: z.array(z.string()) })
    .safeParse(extractJson(answer));
  if (!parsed.success)
    throw new SupportError(
      "The AI answer could not be used. Write the guidance by hand.",
    );
  let drafted = 0;
  await db.transaction(async (tx) => {
    for (const [i, s] of steps.entries()) {
      const text = parsed.data.steps[i]
        ?.trim()
        .replace(/\s+/g, " ")
        .slice(0, 400);
      if (!text || s.guidance) continue; // never overwrite what the teacher wrote
      await tx
        .update(st)
        .set({ guidance: text, guidanceFromAi: true })
        .where(and(eq(st.tenantId, context.tenantId), eq(st.id, s.id)));
      drafted++;
    }
    await audit(
      tx,
      context,
      "support_path.guidance_drafted",
      "support_path",
      path.id,
      {
        drafted,
      },
    );
  });
  return { drafted };
}

// ---------------------------------------------------------------- suggestions

export type SuggestionView = {
  id: string;
  enrollmentId: string;
  fullName: string;
  direction: SuggestionDirection;
  step: {
    id: string;
    kind: SupportStepKind;
    activityTitle: string;
    guidance: string;
  };
  finalStep: {
    id: string;
    kind: SupportStepKind;
    activityTitle: string;
  } | null;
  reasoning: string;
  evidence: { id: string; result: string; type: string; recordedAt: Date }[];
  alternatives: OtherExplanation[];
  otherReason: OtherExplanation | null;
  status: SuggestionStatus;
  teacherNote: string | null;
  outcome: SuggestionOutcome | null;
  createdAt: Date;
};

const STATE_STEPS: Record<
  "may_need_help" | "mixed" | "understood",
  SupportStepKind[]
> = {
  may_need_help: ["check_prerequisite", "concrete_example", "worked_example"],
  mixed: ["similar_less_support", "worked_example", "concrete_example"],
  understood: ["unfamiliar_application"],
};

/** The step for a judgement: the first kind in the path, in the order above. Pure; tested. */
export function chooseStep<T extends { kind: SupportStepKind }>(
  state: "not_enough" | "may_need_help" | "mixed" | "understood",
  steps: T[],
): { step: T; direction: SuggestionDirection } | null {
  if (state === "not_enough") return null;
  for (const kind of STATE_STEPS[state]) {
    const step = steps.find((s) => s.kind === kind);
    if (step)
      return {
        step,
        direction: state === "understood" ? "challenge" : "support",
      };
  }
  return null;
}

async function scopeFor(
  db: Database,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
) {
  assertCan(context, "insights.record");
  await assertFeature(db, context.tenantId, SUPPORT_FLAG);
  const scope = await loadInsightScope(db, context, groupKey, conceptId);
  if (!scope) throw new SupportError("Not found.", "not_found");
  return scope;
}

/**
 * Proposes one step per child whose evidence allows a conclusion, from the concept's reviewed path. A child with an
 * open proposal gets nothing new; the same evidence never yields a second proposal once decided.
 */
export async function proposeSupport(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; conceptId: string },
): Promise<{ proposed: number; noPath: boolean }> {
  const scope = await scopeFor(db, context, input.groupKey, input.conceptId);
  const t = context.tenantId;
  const [path] = await db
    .select({ id: sp.id })
    .from(sp)
    .where(
      and(
        eq(sp.tenantId, t),
        eq(sp.conceptId, scope.concept.id),
        eq(sp.status, "reviewed"),
      ),
    );
  if (!path) return { proposed: 0, noPath: true };
  const steps = await pathSteps(db, t, path.id);
  const [settings, children] = await Promise.all([
    loadInsightSettings(db, t),
    insightRoster(db, t, scope.group, scope.branchProgramId),
  ]);
  if (!children.length) return { proposed: 0, noPath: false };
  const ids = children.map((c) => c.enrollmentId);
  const evidence = await db
    .select({
      id: ev.id,
      enrollmentId: ev.enrollmentId,
      result: ev.result,
      recordedAt: ev.recordedAt,
    })
    .from(ev)
    .where(
      and(
        eq(ev.tenantId, t),
        eq(ev.conceptId, scope.concept.id),
        inArray(ev.enrollmentId, ids),
        isNull(ev.withdrawnAt),
      ),
    );
  const open = new Set(
    (
      await db
        .select({ enrollmentId: sg.enrollmentId })
        .from(sg)
        .where(
          and(
            eq(sg.tenantId, t),
            eq(sg.conceptId, scope.concept.id),
            eq(sg.status, "proposed"),
            inArray(sg.enrollmentId, ids),
          ),
        )
    ).map((r) => r.enrollmentId),
  );
  let proposed = 0;
  await db.transaction(async (tx) => {
    for (const child of children) {
      if (open.has(child.enrollmentId)) continue;
      const mine = evidence.filter(
        (e) => e.enrollmentId === child.enrollmentId,
      );
      const judgement = judge(mine, settings.minEvidence);
      const choice = chooseStep(judgement.state, steps);
      if (!choice) continue;
      const basis = judgement.basis;
      const count = (r: string) => basis.filter((b) => b.result === r).length;
      const reasoning = [
        `Latest ${basis.length} pieces of evidence on ${scope.concept.title}: ${count("understood")} understood, ${count("partly")} partly, ${count("not_yet")} not yet.`,
        choice.direction === "challenge"
          ? `The evidence shows readiness, so the suggestion is a challenge: ${STEP_WORDS[choice.step.kind]}.`
          : `Suggested next step: ${STEP_WORDS[choice.step.kind]}. Before using it, rule out language, wording, access and the design of the task.`,
      ].join(" ");
      const [row] = await tx
        .insert(sg)
        .values({
          tenantId: t,
          pathId: path.id,
          stepId: choice.step.id,
          conceptId: scope.concept.id,
          studentId: child.studentId,
          enrollmentId: child.enrollmentId,
          direction: choice.direction,
          evidenceIds: basis.map((b) => b.id),
          reasoning,
          proposalKey: `${child.enrollmentId}:${scope.concept.id}:${basis[0]!.id}:${basis.length}`,
        })
        .onConflictDoNothing()
        .returning({ id: sg.id });
      if (row) proposed++;
    }
    await audit(tx, context, "support.proposed", "concept", scope.concept.id, {
      group: scope.groupKey,
      proposed,
    });
  });
  return { proposed, noPath: false };
}

export const decisionSchema = z
  .object({
    groupKey: z.string(),
    suggestionId: z.string(),
    decision: z.enum(["accept", "edit", "reject"]),
    stepId: z.string().optional(),
    note: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().max(300, "Keep the note to 300 characters."))
      .default(""),
    otherReason: z.enum(OTHER_EXPLANATIONS).nullable().default(null),
  })
  .refine((d) => d.decision !== "edit" || !!d.stepId, {
    message: "Choose the step to use instead.",
  });

/** Records the teacher's decision once. Editing means choosing another step of the same path. */
export async function decideSuggestion(
  db: Database,
  context: AccessContext,
  input: z.input<typeof decisionSchema>,
): Promise<void> {
  const data = decisionSchema.parse(input);
  if (!idSchema.safeParse(data.suggestionId).success)
    throw new SupportError("Not found.", "not_found");
  const [row] = await db
    .select()
    .from(sg)
    .where(
      and(eq(sg.tenantId, context.tenantId), eq(sg.id, data.suggestionId)),
    );
  if (!row) throw new SupportError("Not found.", "not_found");
  const scope = await scopeFor(db, context, data.groupKey, row.conceptId);
  const roster = await insightRoster(
    db,
    context.tenantId,
    scope.group,
    scope.branchProgramId,
  );
  if (!roster.some((r) => r.enrollmentId === row.enrollmentId))
    throw new SupportError("Not found.", "not_found");
  if (row.status !== "proposed")
    throw new SupportError("This suggestion was already decided.", "state");
  let finalStepId: string | null = null;
  if (data.decision === "edit") {
    const steps = await pathSteps(db, context.tenantId, row.pathId);
    const chosen = steps.find((s) => s.id === data.stepId);
    if (!chosen || chosen.id === row.stepId)
      throw new SupportError("Choose another step of the same path.");
    finalStepId = chosen.id;
  }
  const status: SuggestionStatus =
    data.decision === "accept"
      ? "accepted"
      : data.decision === "edit"
        ? "edited"
        : "rejected";
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(sg)
      .set({
        status,
        finalStepId,
        teacherNote: data.note || null,
        otherReason: data.otherReason,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(sg.tenantId, context.tenantId),
          eq(sg.id, row.id),
          eq(sg.status, "proposed"),
        ),
      )
      .returning({ id: sg.id });
    if (!updated.length)
      throw new SupportError("This suggestion was already decided.", "state");
    await audit(tx, context, "support.decided", "support_suggestion", row.id, {
      status,
      otherReason: data.otherReason,
    });
  });
}

/**
 * Records, once, whether evidence after an accepted or edited suggestion shows the concept understood. Suggestions with
 * no later evidence stay open ("no new evidence yet").
 */
export async function checkSupportOutcomes(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; conceptId: string },
): Promise<{ recorded: number }> {
  const scope = await scopeFor(db, context, input.groupKey, input.conceptId);
  const t = context.tenantId;
  const roster = await insightRoster(db, t, scope.group, scope.branchProgramId);
  if (!roster.length) return { recorded: 0 };
  const pending = await db
    .select({
      id: sg.id,
      enrollmentId: sg.enrollmentId,
      decidedAt: sg.decidedAt,
    })
    .from(sg)
    .where(
      and(
        eq(sg.tenantId, t),
        eq(sg.conceptId, scope.concept.id),
        inArray(sg.status, ["accepted", "edited"]),
        isNull(sg.outcome),
        inArray(
          sg.enrollmentId,
          roster.map((r) => r.enrollmentId),
        ),
      ),
    );
  let recorded = 0;
  for (const s of pending) {
    const later = await db
      .select({ result: ev.result })
      .from(ev)
      .where(
        and(
          eq(ev.tenantId, t),
          eq(ev.conceptId, scope.concept.id),
          eq(ev.enrollmentId, s.enrollmentId),
          isNull(ev.withdrawnAt),
          gt(ev.recordedAt, s.decidedAt!),
        ),
      )
      .orderBy(desc(ev.recordedAt))
      .limit(1);
    if (!later.length) continue;
    const outcome: SuggestionOutcome =
      later[0]!.result === "understood" ? "improved" : "not_yet";
    await db.transaction(async (tx) => {
      await tx
        .update(sg)
        .set({ outcome, outcomeCheckedAt: new Date() })
        .where(and(eq(sg.tenantId, t), eq(sg.id, s.id), isNull(sg.outcome)));
      await audit(
        tx,
        context,
        "support.outcome_recorded",
        "support_suggestion",
        s.id,
        { outcome },
      );
    });
    recorded++;
  }
  return { recorded };
}

/** The class's suggestions on the concept, newest first, for the teacher's review screen. */
export async function listSuggestions(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; conceptId: string },
): Promise<{
  conceptTitle: string;
  groupLabel: string;
  pathId: string | null;
  steps: PathStepView[];
  suggestions: SuggestionView[];
} | null> {
  if (!can(context, "insights.record")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, SUPPORT_FLAG)))
    return null;
  const scope = await loadInsightScope(
    db,
    context,
    input.groupKey,
    input.conceptId,
  );
  if (!scope) return null;
  const t = context.tenantId;
  const roster = await insightRoster(db, t, scope.group, scope.branchProgramId);
  const names = new Map(roster.map((r) => [r.enrollmentId, r.fullName]));
  const [path] = await db
    .select({ id: sp.id })
    .from(sp)
    .where(
      and(
        eq(sp.tenantId, t),
        eq(sp.conceptId, scope.concept.id),
        eq(sp.status, "reviewed"),
      ),
    );
  const rows = roster.length
    ? await db
        .select()
        .from(sg)
        .where(
          and(
            eq(sg.tenantId, t),
            eq(sg.conceptId, scope.concept.id),
            inArray(sg.enrollmentId, [...names.keys()]),
          ),
        )
        .orderBy(desc(sg.createdAt))
    : [];
  const pathIds = [
    ...new Set(rows.map((r) => r.pathId).concat(path ? [path.id] : [])),
  ];
  const allSteps = new Map<string, PathStepView>();
  for (const id of pathIds)
    for (const s of await pathSteps(db, t, id)) allSteps.set(s.id, s);
  const evidenceIds = [...new Set(rows.flatMap((r) => r.evidenceIds))];
  const evidence = new Map(
    (evidenceIds.length
      ? await db
          .select({
            id: ev.id,
            result: ev.result,
            type: ev.evidenceType,
            recordedAt: ev.recordedAt,
          })
          .from(ev)
          .where(and(eq(ev.tenantId, t), inArray(ev.id, evidenceIds)))
      : []
    ).map((e) => [e.id, e]),
  );
  return {
    conceptTitle: scope.concept.title,
    groupLabel: scope.groupLabel,
    pathId: path?.id ?? null,
    steps: path ? await pathSteps(db, t, path.id) : [],
    suggestions: rows.map((r) => {
      const step = allSteps.get(r.stepId)!;
      const final = r.finalStepId ? allSteps.get(r.finalStepId)! : null;
      return {
        id: r.id,
        enrollmentId: r.enrollmentId,
        fullName: names.get(r.enrollmentId) ?? "",
        direction: r.direction,
        step: {
          id: step.id,
          kind: step.kind,
          activityTitle: step.activityTitle,
          guidance: step.guidance,
        },
        finalStep: final
          ? {
              id: final.id,
              kind: final.kind,
              activityTitle: final.activityTitle,
            }
          : null,
        reasoning: r.reasoning,
        evidence: r.evidenceIds
          .map((id) => evidence.get(id))
          .filter((e): e is NonNullable<typeof e> => !!e),
        alternatives: r.alternatives,
        otherReason: r.otherReason,
        status: r.status,
        teacherNote: r.teacherNote,
        outcome: r.outcome,
        createdAt: r.createdAt,
      };
    }),
  };
}

export {
  supportForEnrollments,
  type StudentSupportItem,
} from "./support-student";
