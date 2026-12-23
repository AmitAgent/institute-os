import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  WORK_STATUSES,
  type WorkSource,
  type WorkStatus,
} from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { canTeachGroup, institutionToday } from "@/modules/staff";
import { ContinuityError } from "./errors";

/**
 * Homework statuses (Phase 69, ADR-0074). One record per student per homework item, created when someone first says
 * something about it; no record means "not recorded". Teachers record any status (paper work, reviewed, excused with a
 * reason, not attempted, found it difficult); a student or a guardian only hands work in. Every change keeps the
 * earlier version (database trigger) and is audited without the text.
 */
export const FLAG = "students.history" as const;
const idSchema = z.uuid();
const ra = schema.resourceAssignments;
const li = schema.learningItems;
const rec = schema.studentActivityRecords;
const en = schema.studentEnrollments;

const text = (max: number, message: string) =>
  z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(z.string().max(max, message));

export type Group = { sectionId: string } | { batchId: string };

/** The sections and batches an enrollment is in now (open placements and batch assignments). */
export async function currentGroups(
  db: DbExecutor,
  tenantId: string,
  enrollmentIds: string[],
): Promise<{ sectionIds: string[]; batchIds: string[] }> {
  if (enrollmentIds.length === 0) return { sectionIds: [], batchIds: [] };
  const pl = schema.enrollmentPlacements;
  const eba = schema.enrollmentBatchAssignments;
  const [sections, batches] = await Promise.all([
    db
      .select({ id: pl.sectionId })
      .from(pl)
      .where(
        and(
          eq(pl.tenantId, tenantId),
          inArray(pl.enrollmentId, enrollmentIds),
          isNull(pl.endedAt),
        ),
      ),
    db
      .select({ id: eba.batchId })
      .from(eba)
      .where(
        and(
          eq(eba.tenantId, tenantId),
          inArray(eba.enrollmentId, enrollmentIds),
          isNull(eba.endedAt),
        ),
      ),
  ]);
  return {
    sectionIds: [
      ...new Set(sections.map((s) => s.id).filter((x): x is string => !!x)),
    ],
    batchIds: [...new Set(batches.map((b) => b.id))],
  };
}

/** A published homework item and the groups of the enrollment it was set for, or null. */
async function homeworkFor(
  db: DbExecutor,
  tenantId: string,
  itemId: string,
  enrollmentId: string,
) {
  if (!idSchema.safeParse(itemId).success) return null;
  if (!idSchema.safeParse(enrollmentId).success) return null;
  const [item] = await db
    .select({
      id: li.id,
      branchId: li.branchId,
      subjectId: li.subjectId,
      publishedAt: li.publishedAt,
    })
    .from(li)
    .where(
      and(
        eq(li.tenantId, tenantId),
        eq(li.id, itemId),
        eq(li.kind, "homework"),
        eq(li.status, "published"),
      ),
    );
  if (!item) return null;
  const [enrollment] = await db
    .select({ id: en.id, studentId: en.studentId, branchId: en.branchId })
    .from(en)
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.id, enrollmentId),
        eq(en.status, "active"),
      ),
    );
  if (!enrollment) return null;
  const groups = await currentGroups(db, tenantId, [enrollmentId]);
  const conditions = [
    groups.sectionIds.length ? inArray(ra.sectionId, groups.sectionIds) : null,
    groups.batchIds.length ? inArray(ra.batchId, groups.batchIds) : null,
  ].filter((c) => c !== null);
  if (conditions.length === 0) return null;
  const shared: Group[] = (
    await db
      .select({ sectionId: ra.sectionId, batchId: ra.batchId })
      .from(ra)
      .where(
        and(
          eq(ra.tenantId, tenantId),
          eq(ra.itemId, itemId),
          or(...conditions),
        ),
      )
  ).map((g) =>
    g.sectionId ? { sectionId: g.sectionId } : { batchId: g.batchId! },
  );
  if (shared.length === 0) return null;
  return { item, enrollment, groups: shared };
}

const existing = (
  db: DbExecutor,
  tenantId: string,
  enrollmentId: string,
  itemId: string,
) =>
  db
    .select()
    .from(rec)
    .where(
      and(
        eq(rec.tenantId, tenantId),
        eq(rec.enrollmentId, enrollmentId),
        eq(rec.learningItemId, itemId),
      ),
    )
    .for("update")
    .then((rows) => rows[0] ?? null);

export const workStatusSchema = z.object({
  itemId: z.string(),
  enrollmentId: z.string(),
  status: z.enum(WORK_STATUSES),
  /** How the teacher knows: paper work brought to class, or what they saw. */
  source: z
    .enum(["teacher_entered_paper", "teacher_observation"])
    .default("teacher_entered_paper"),
  comment: text(500, "Keep the comment to 500 characters.").default(""),
  internalNote: text(500, "Keep the staff note to 500 characters.").default(""),
  excusedReason: text(200, "Keep the reason to 200 characters.").default(""),
  /** Why a status already recorded is being changed. */
  reason: text(300, "Keep the reason to 300 characters.").default(""),
});

/**
 * A teacher records one student's homework status. Teachers of a group the item was set for (`homework.manage`), or
 * reviewers in its branch (`homework.review`). Changing an earlier status needs a reason; the earlier version stays.
 */
export async function recordWorkStatus(
  db: Database,
  context: AccessContext,
  input: z.input<typeof workStatusSchema>,
): Promise<{ id: string; version: number }> {
  if (!can(context, "homework.manage") && !can(context, "homework.review"))
    throw new ContinuityError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, FLAG);
  const data = workStatusSchema.parse(input);
  if (data.status === "excused" && data.excusedReason.length < 3)
    throw new ContinuityError("Say why the work is excused.");
  return db.transaction(async (tx) => {
    const found = await homeworkFor(
      tx,
      context.tenantId,
      data.itemId,
      data.enrollmentId,
    );
    if (!found) throw new ContinuityError("Not found.", "not_found");
    const reviewer =
      can(context, "homework.review") &&
      canAccessBranch(context, found.item.branchId);
    let teaches = false;
    if (!reviewer && can(context, "homework.manage"))
      for (const g of found.groups)
        if (await canTeachGroup(tx, context, g)) {
          teaches = true;
          break;
        }
    if (!reviewer && !teaches)
      throw new ContinuityError("Not found.", "not_found");
    const before = await existing(
      tx,
      context.tenantId,
      data.enrollmentId,
      data.itemId,
    );
    const values = {
      status: data.status,
      teacherComment: data.comment,
      internalNote: data.internalNote,
      excusedReason: data.status === "excused" ? data.excusedReason : null,
      statusChangedByUserId: context.userId,
      statusChangedAt: new Date(),
    };
    let id: string;
    let version: number;
    if (!before) {
      const [row] = await tx
        .insert(rec)
        .values({
          tenantId: context.tenantId,
          studentId: found.enrollment.studentId,
          enrollmentId: data.enrollmentId,
          kind: "homework",
          learningItemId: data.itemId,
          subjectId: found.item.subjectId,
          assignedOn: await publishedDay(
            tx,
            context.tenantId,
            found.item.publishedAt,
          ),
          source: data.source,
          ...values,
        })
        .returning({ id: rec.id, version: rec.version });
      ({ id, version } = row!);
    } else {
      if (before.status !== data.status && data.reason.length < 3)
        throw new ContinuityError("Say why the status is changing.");
      // Work a student or family handed in keeps that source when the teacher reviews it.
      const keepsSource =
        (before.source === "student_submitted" ||
          before.source === "guardian_submitted") &&
        (data.status === "submitted" || data.status === "reviewed");
      const [row] = await tx
        .update(rec)
        .set({
          ...values,
          source: keepsSource ? before.source : data.source,
          version: before.version + 1,
          changeReason: data.reason || null,
        })
        .where(and(eq(rec.tenantId, context.tenantId), eq(rec.id, before.id)))
        .returning({ id: rec.id, version: rec.version });
      ({ id, version } = row!);
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "homework.status_recorded",
      resourceType: "student_activity_record",
      resourceId: id,
      previousValues: before
        ? { status: before.status, version: before.version }
        : null,
      newValues: { status: data.status, version },
      requestId: context.requestId ?? null,
    });
    return { id, version };
  });
}

/** The institution's calendar day an item was published (its timezone). */
const publishedDay = (db: DbExecutor, tenantId: string, at: Date | null) =>
  institutionToday(db as Database, tenantId, at ?? new Date());

export type FamilyActor = {
  tenantId: string;
  userId: string;
  requestId: string | null;
  source: Extract<WorkSource, "student_submitted" | "guardian_submitted">;
};

/**
 * A student or guardian says the work is handed in. NOT permission-checked: called only by the student and parent
 * portals after they have decided who the student is from the session. The student must be in a group the item was
 * set for now. Work the teacher has already reviewed or excused stays as the teacher recorded it.
 */
export async function familySubmitHomework(
  db: Database,
  actor: FamilyActor,
  input: { studentId: string; itemId: string; note: string },
): Promise<{ status: WorkStatus }> {
  await assertFeature(db, actor.tenantId, FLAG);
  const note = text(500, "Keep the note to 500 characters.").parse(input.note);
  if (!idSchema.safeParse(input.studentId).success)
    throw new ContinuityError("Not found.", "not_found");
  return db.transaction(async (tx) => {
    const enrollments = await tx
      .select({ id: en.id })
      .from(en)
      .where(
        and(
          eq(en.tenantId, actor.tenantId),
          eq(en.studentId, input.studentId),
          eq(en.status, "active"),
        ),
      );
    let found: Awaited<ReturnType<typeof homeworkFor>> = null;
    for (const e of enrollments) {
      found = await homeworkFor(tx, actor.tenantId, input.itemId, e.id);
      if (found) break;
    }
    if (!found) throw new ContinuityError("Not found.", "not_found");
    const before = await existing(
      tx,
      actor.tenantId,
      found.enrollment.id,
      found.item.id,
    );
    if (before && (before.status === "reviewed" || before.status === "excused"))
      throw new ContinuityError(
        "Your teacher has already recorded this work.",
        "already_decided",
      );
    if (before?.status === "submitted" && before.note === note)
      return { status: "submitted" as const };
    let id: string;
    if (!before) {
      const [row] = await tx
        .insert(rec)
        .values({
          tenantId: actor.tenantId,
          studentId: found.enrollment.studentId,
          enrollmentId: found.enrollment.id,
          kind: "homework",
          learningItemId: found.item.id,
          subjectId: found.item.subjectId,
          assignedOn: await publishedDay(
            tx,
            actor.tenantId,
            found.item.publishedAt,
          ),
          status: "submitted",
          source: actor.source,
          note,
          statusChangedByUserId: actor.userId,
        })
        .returning({ id: rec.id });
      id = row!.id;
    } else {
      const [row] = await tx
        .update(rec)
        .set({
          status: "submitted",
          source: actor.source,
          note,
          excusedReason: null,
          version: before.version + 1,
          changeReason: null,
          statusChangedByUserId: actor.userId,
          statusChangedAt: new Date(),
        })
        .where(and(eq(rec.tenantId, actor.tenantId), eq(rec.id, before.id)))
        .returning({ id: rec.id });
      id = row!.id;
    }
    await writeAuditLog(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      source: "app",
      action: "homework.handed_in",
      resourceType: "student_activity_record",
      resourceId: id,
      newValues: { by: actor.source },
      requestId: actor.requestId,
    });
    return { status: "submitted" as const };
  });
}

export type WorkSheetRow = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  group: string;
  status: WorkStatus | "not_recorded";
  source: WorkSource | null;
  note: string;
  comment: string;
  internalNote: string;
  excusedReason: string | null;
  version: number;
};

/**
 * The students a published homework item was set for, with each one's status, for the teacher's marking screen.
 * Teachers see the groups they teach; reviewers every group in their branches. Null when off or not allowed.
 */
export async function getWorkSheet(
  db: Database,
  context: AccessContext,
  itemId: string,
): Promise<WorkSheetRow[] | null> {
  if (!idSchema.safeParse(itemId).success) return null;
  if (!can(context, "homework.manage") && !can(context, "homework.review"))
    return null;
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return null;
  const [item] = await db
    .select({ id: li.id, branchId: li.branchId })
    .from(li)
    .where(
      and(
        eq(li.tenantId, context.tenantId),
        eq(li.id, itemId),
        eq(li.kind, "homework"),
        eq(li.status, "published"),
      ),
    );
  if (!item) return null;
  const reviewer =
    can(context, "homework.review") && canAccessBranch(context, item.branchId);
  const targets = await db
    .select({ sectionId: ra.sectionId, batchId: ra.batchId })
    .from(ra)
    .where(and(eq(ra.tenantId, context.tenantId), eq(ra.itemId, itemId)));
  const groups: Group[] = [];
  for (const t of targets) {
    const g: Group = t.sectionId
      ? { sectionId: t.sectionId }
      : { batchId: t.batchId! };
    if (
      reviewer ||
      (can(context, "homework.manage") && (await canTeachGroup(db, context, g)))
    )
      groups.push(g);
  }
  if (groups.length === 0) return null;
  const roster: {
    enrollmentId: string;
    studentId: string;
    fullName: string;
    group: string;
  }[] = [];
  for (const g of groups) {
    const rows = await db.execute<{
      enrollment_id: string;
      student_id: string;
      full_name: string;
      group_name: string;
    }>(
      "sectionId" in g
        ? sql`select e.id as enrollment_id, s.id as student_id, s.full_name, c.name || ' ' || sec.name as group_name
            from enrollment_placements p
            join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id and e.status = 'active'
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            join school_sections sec on sec.tenant_id = p.tenant_id and sec.id = p.section_id
            join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
            where p.tenant_id = ${context.tenantId} and p.section_id = ${g.sectionId} and p.ended_at is null`
        : sql`select e.id as enrollment_id, s.id as student_id, s.full_name, b.name as group_name
            from enrollment_batch_assignments a
            join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id and e.status = 'active'
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
            where a.tenant_id = ${context.tenantId} and a.batch_id = ${g.batchId} and a.ended_at is null`,
    );
    for (const r of rows.rows)
      roster.push({
        enrollmentId: r.enrollment_id,
        studentId: r.student_id,
        fullName: r.full_name,
        group: r.group_name,
      });
  }
  const unique = [...new Map(roster.map((r) => [r.enrollmentId, r])).values()];
  const records = unique.length
    ? await db
        .select()
        .from(rec)
        .where(
          and(
            eq(rec.tenantId, context.tenantId),
            eq(rec.learningItemId, itemId),
            inArray(
              rec.enrollmentId,
              unique.map((r) => r.enrollmentId),
            ),
          ),
        )
    : [];
  const byEnrollment = new Map(records.map((r) => [r.enrollmentId, r]));
  return unique
    .map((r) => {
      const x = byEnrollment.get(r.enrollmentId);
      return {
        ...r,
        status: x?.status ?? ("not_recorded" as const),
        source: x?.source ?? null,
        note: x?.note ?? "",
        comment: x?.teacherComment ?? "",
        internalNote: x?.internalNote ?? "",
        excusedReason: x?.excusedReason ?? null,
        version: x?.version ?? 0,
      };
    })
    .sort((a, b) =>
      a.fullName === b.fullName
        ? a.enrollmentId.localeCompare(b.enrollmentId)
        : a.fullName.localeCompare(b.fullName),
    );
}
