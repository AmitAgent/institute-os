import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  CREATIVE_KINDS,
  type CreativeKind,
} from "@/lib/db/schema/student-experience";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { can, type AccessContext } from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { EXPERIENCE_FLAG, ExperienceError } from "./experience-family";
import { insightRoster, loadInsightScope, type InsightScope } from "./insights";

/**
 * Student experience, the staff side (Phase 72, ADR-0077), for one class or batch and one concept:
 *
 * - Choice: the teacher may narrow what students choose from to two or three published activities of the concept
 *   given to the class (ideally of different kinds); with no choice set, every published one is offered.
 * - Creative tasks (draw, build, make, explain to a friend) are optional and done away from the screen; the teacher
 *   records what came of each child's as a `project` in the learning history (Phase 69), never as a mark.
 *
 * `insights.read` sees, `insights.record` changes; both only for a class the person teaches or reviews.
 */
const cs = schema.activityChoiceSets;
const ct = schema.creativeTasks;
const act = schema.learningActivities;
const asg = schema.activityAssignments;
const rec = schema.studentActivityRecords;
const idSchema = z.uuid();

async function scopeFor(
  db: DbExecutor,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
  write: boolean,
): Promise<InsightScope> {
  if (write && !can(context, "insights.record"))
    throw new ExperienceError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, EXPERIENCE_FLAG);
  const scope = idSchema.safeParse(conceptId).success
    ? await loadInsightScope(db, context, groupKey, conceptId)
    : null;
  if (!scope) throw new ExperienceError("Not found.", "not_found");
  return scope;
}

const groupColumns = (scope: InsightScope) =>
  "sectionId" in scope.group
    ? { sectionId: scope.group.sectionId, batchId: null }
    : { sectionId: null, batchId: scope.group.batchId };

const groupWhere = (
  table: { sectionId: typeof cs.sectionId; batchId: typeof cs.batchId },
  scope: InsightScope,
) =>
  "sectionId" in scope.group
    ? eq(table.sectionId, scope.group.sectionId)
    : eq(table.batchId, scope.group.batchId);

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceType: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    newValues: values,
    requestId: context.requestId ?? null,
  });

// ----------------------------------------------------------------------- page

export type ExperiencePage = {
  groupKey: string;
  groupLabel: string;
  conceptId: string;
  conceptTitle: string;
  /** Published activities of the concept given to this class. */
  activities: { id: string; title: string; type: string; chosen: boolean }[];
  /** True when the teacher narrowed the choice. */
  restricted: boolean;
  tasks: {
    id: string;
    kind: CreativeKind;
    title: string;
    instructions: string;
    archived: boolean;
    results: { enrollmentId: string; status: string; comment: string }[];
  }[];
  roster: { enrollmentId: string; fullName: string }[];
  canEdit: boolean;
};

export async function getExperiencePage(
  db: Database,
  context: AccessContext,
  groupKey: string,
  conceptId: string,
): Promise<ExperiencePage | null> {
  if (!(await isFeatureEnabled(db, context.tenantId, EXPERIENCE_FLAG)))
    return null;
  const scope = idSchema.safeParse(conceptId).success
    ? await loadInsightScope(db, context, groupKey, conceptId)
    : null;
  if (!scope) return null;
  const t = context.tenantId;
  const [published, [set], tasks, roster] = await Promise.all([
    db
      .select({ id: act.id, title: act.title, type: act.type })
      .from(act)
      .where(
        and(
          eq(act.tenantId, t),
          eq(act.conceptId, conceptId),
          eq(act.status, "published"),
          sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${act.tenantId} and ${asg.activityId} = ${act.id} and ${groupWhere(asg as never, scope)})`,
        ),
      )
      .orderBy(asc(act.title), asc(act.id)),
    db
      .select({ activityIds: cs.activityIds })
      .from(cs)
      .where(
        and(
          eq(cs.tenantId, t),
          eq(cs.conceptId, conceptId),
          groupWhere(cs, scope),
        ),
      ),
    db
      .select()
      .from(ct)
      .where(
        and(
          eq(ct.tenantId, t),
          eq(ct.conceptId, conceptId),
          groupWhere(ct as never, scope),
        ),
      )
      .orderBy(desc(ct.createdAt), desc(ct.id)),
    insightRoster(db, t, scope.group, scope.branchProgramId),
  ]);
  const ids = roster.map((r) => r.enrollmentId);
  const results =
    tasks.length && ids.length
      ? await db
          .select({
            enrollmentId: rec.enrollmentId,
            title: rec.title,
            assignedOn: rec.assignedOn,
            status: rec.status,
            comment: rec.teacherComment,
          })
          .from(rec)
          .where(
            and(
              eq(rec.tenantId, t),
              eq(rec.kind, "project"),
              inArray(rec.enrollmentId, ids),
              inArray(
                rec.title,
                tasks.map((x) => x.title),
              ),
            ),
          )
      : [];
  return {
    groupKey: scope.groupKey,
    groupLabel: scope.groupLabel,
    conceptId,
    conceptTitle: scope.concept.title,
    activities: published.map((a) => ({
      ...a,
      chosen: set ? set.activityIds.includes(a.id) : true,
    })),
    restricted: !!set,
    tasks: tasks.map((x) => ({
      id: x.id,
      kind: x.kind,
      title: x.title,
      instructions: x.instructions,
      archived: !!x.archivedAt,
      results: results
        .filter(
          (r) => r.title === x.title && r.assignedOn === dayOf(x.createdAt),
        )
        .map((r) => ({
          enrollmentId: r.enrollmentId,
          status: r.status,
          comment: r.comment,
        })),
    })),
    roster: roster.map((r) => ({
      enrollmentId: r.enrollmentId,
      fullName: r.fullName,
    })),
    canEdit: can(context, "insights.record"),
  };
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

// --------------------------------------------------------------------- choice

const choiceSchema = z.object({
  groupKey: z.string().min(1).max(100),
  conceptId: idSchema,
  activityIds: z
    .array(idSchema)
    .max(3, "Choose two or three activities.")
    .refine(
      (v) => v.length !== 1,
      "Choose two or three activities, or none to offer all.",
    ),
});

/** Narrows the choice to two or three activities; an empty list offers every published one again. */
export async function setChoiceSet(
  db: Database,
  context: AccessContext,
  input: z.input<typeof choiceSchema>,
): Promise<void> {
  const data = choiceSchema.parse(input);
  const ids = [...new Set(data.activityIds)];
  await db.transaction(async (tx) => {
    const scope = await scopeFor(
      tx,
      context,
      data.groupKey,
      data.conceptId,
      true,
    );
    const where = and(
      eq(cs.tenantId, context.tenantId),
      eq(cs.conceptId, data.conceptId),
      groupWhere(cs, scope),
    );
    const [existing] = await tx.select({ id: cs.id }).from(cs).where(where);
    if (!ids.length) {
      if (existing) await tx.delete(cs).where(where);
    } else if (existing) {
      await tx
        .update(cs)
        .set({ activityIds: ids, setByUserId: context.userId })
        .where(where);
    } else {
      await tx.insert(cs).values({
        tenantId: context.tenantId,
        ...groupColumns(scope),
        conceptId: data.conceptId,
        activityIds: ids,
        setByUserId: context.userId,
      });
    }
    await audit(tx, context, "activity_choice.set", "concept", data.conceptId, {
      groupKey: scope.groupKey,
      activityIds: ids,
    });
  });
}

// -------------------------------------------------------------------- creative

const taskSchema = z.object({
  groupKey: z.string().min(1).max(100),
  conceptId: idSchema,
  kind: z.enum(CREATIVE_KINDS, "Choose what the children make."),
  title: z.string().trim().min(3, "Give it a short title.").max(120),
  instructions: z
    .string()
    .trim()
    .min(10, "Say what to do, without a screen.")
    .max(800),
});

export async function createCreativeTask(
  db: Database,
  context: AccessContext,
  input: z.input<typeof taskSchema>,
): Promise<{ id: string }> {
  const data = taskSchema.parse(input);
  return db.transaction(async (tx) => {
    const scope = await scopeFor(
      tx,
      context,
      data.groupKey,
      data.conceptId,
      true,
    );
    const [row] = await tx
      .insert(ct)
      .values({
        tenantId: context.tenantId,
        ...groupColumns(scope),
        conceptId: data.conceptId,
        kind: data.kind,
        title: data.title,
        instructions: data.instructions,
        createdByUserId: context.userId,
      })
      .returning({ id: ct.id });
    await audit(
      tx,
      context,
      "creative_task.created",
      "creative_task",
      row!.id,
      {
        kind: data.kind,
      },
    );
    return { id: row!.id };
  });
}

async function loadTask(
  db: DbExecutor,
  context: AccessContext,
  groupKey: string,
  taskId: string,
) {
  if (!idSchema.safeParse(taskId).success)
    throw new ExperienceError("Not found.", "not_found");
  const [task] = await db
    .select()
    .from(ct)
    .where(and(eq(ct.tenantId, context.tenantId), eq(ct.id, taskId)));
  if (!task?.conceptId) throw new ExperienceError("Not found.", "not_found");
  const scope = await scopeFor(db, context, groupKey, task.conceptId, true);
  const cols = groupColumns(scope);
  if (cols.sectionId !== task.sectionId || cols.batchId !== task.batchId)
    throw new ExperienceError("Not found.", "not_found");
  return { task, scope };
}

export async function archiveCreativeTask(
  db: Database,
  context: AccessContext,
  input: { groupKey: string; taskId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const { task } = await loadTask(tx, context, input.groupKey, input.taskId);
    if (task.archivedAt) return;
    await tx
      .update(ct)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(ct.tenantId, context.tenantId),
          eq(ct.id, task.id),
          isNull(ct.archivedAt),
        ),
      );
    await audit(
      tx,
      context,
      "creative_task.archived",
      "creative_task",
      task.id,
    );
  });
}

export const CREATIVE_RESULTS = [
  "reviewed",
  "not_attempted",
  "excused",
] as const;

const resultSchema = z.object({
  groupKey: z.string().min(1).max(100),
  taskId: idSchema,
  enrollmentId: idSchema,
  result: z.enum(CREATIVE_RESULTS, "Choose what happened."),
  comment: z.string().trim().max(500).default(""),
});

/**
 * Records what came of one child's creative task as a `project` in the learning history: shown, not done, or excused.
 * Recording again keeps the earlier version (Phase 69). Never a mark.
 */
export async function recordCreativeResult(
  db: Database,
  context: AccessContext,
  input: z.input<typeof resultSchema>,
): Promise<void> {
  const data = resultSchema.parse(input);
  await db.transaction(async (tx) => {
    const { task, scope } = await loadTask(
      tx,
      context,
      data.groupKey,
      data.taskId,
    );
    const child = (
      await insightRoster(
        tx,
        context.tenantId,
        scope.group,
        scope.branchProgramId,
      )
    ).find((c) => c.enrollmentId === data.enrollmentId);
    if (!child) throw new ExperienceError("Not found.", "not_found");
    const assignedOn = dayOf(task.createdAt);
    const values = {
      status: data.result,
      teacherComment: data.comment,
      excusedReason:
        data.result === "excused" ? "Excused by the teacher" : null,
      statusChangedByUserId: context.userId,
      statusChangedAt: new Date(),
    };
    const [existing] = await tx
      .select({ id: rec.id, version: rec.version })
      .from(rec)
      .where(
        and(
          eq(rec.tenantId, context.tenantId),
          eq(rec.enrollmentId, child.enrollmentId),
          eq(rec.kind, "project"),
          eq(rec.title, task.title),
          eq(rec.assignedOn, assignedOn),
        ),
      )
      .for("update");
    let id: string;
    if (existing) {
      await tx
        .update(rec)
        .set({
          ...values,
          version: existing.version + 1,
          changeReason: "Recorded again",
        })
        .where(
          and(eq(rec.tenantId, context.tenantId), eq(rec.id, existing.id)),
        );
      id = existing.id;
    } else {
      const [row] = await tx
        .insert(rec)
        .values({
          tenantId: context.tenantId,
          studentId: child.studentId,
          enrollmentId: child.enrollmentId,
          kind: "project",
          title: task.title,
          assignedOn,
          source: "teacher_observation",
          ...values,
        })
        .returning({ id: rec.id });
      id = row!.id;
    }
    await audit(
      tx,
      context,
      "creative_task.result_recorded",
      "student_activity_record",
      id,
      {
        taskId: task.id,
        result: data.result,
      },
    );
  });
}
