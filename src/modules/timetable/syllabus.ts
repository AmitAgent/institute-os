import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { LessonProgressStatus } from "@/lib/db/schema";
import { LESSON_PROGRESS_STATUSES } from "@/lib/db/schema/timetable";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { canTeachGroup, institutionToday } from "@/modules/staff";
import {
  groupSchema,
  TimetableNotFoundError,
  type TimetableGroup,
} from "./timetable";

/**
 * Syllabus units and lesson progress (Phase 24B, ADR-0031).
 *
 * Planners (`syllabus.manage`) write a subject's units in their branches and see every class's progress there. A
 * teacher (`syllabus.progress`) records progress only for a class or batch they currently teach, and only for a
 * subject they teach in it as its subject teacher (being class teacher is not enough). Others see nothing.
 */
const unit = schema.syllabusUnits;
const prog = schema.lessonProgress;
const subj = schema.subjects;

const idSchema = z.uuid();

export const unitSchema = z.object({
  subjectId: idSchema,
  title: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v),
    z
      .string()
      .min(1, "Enter the unit's title.")
      .max(150, "Keep the title to 150 characters."),
  ),
});

export const progressSchema = z.object({
  unitId: idSchema,
  group: groupSchema,
  status: z.enum(LESSON_PROGRESS_STATUSES, "Choose a status."),
  note: z
    .preprocess(
      (v) => (typeof v === "string" ? v.trim() || null : (v ?? null)),
      z.string().max(500, "Keep the note to 500 characters.").nullable(),
    )
    .optional(),
});

async function loadSubject(db: Database, tenantId: string, subjectId: string) {
  if (!idSchema.safeParse(subjectId).success) return null;
  const [row] = await db
    .select({
      id: subj.id,
      name: subj.name,
      branchId: subj.branchId,
      branchProgramId: subj.branchProgramId,
    })
    .from(subj)
    .where(
      and(
        eq(subj.tenantId, tenantId),
        eq(subj.id, subjectId),
        isNull(subj.archivedAt),
      ),
    );
  return row ?? null;
}

/** Adds a unit at the end of a subject's syllabus. */
export async function createSyllabusUnit(
  db: Database,
  context: AccessContext,
  input: z.input<typeof unitSchema>,
): Promise<{ id: string }> {
  assertCan(context, "syllabus.manage");
  const data = unitSchema.parse(input);
  const subject = await loadSubject(db, context.tenantId, data.subjectId);
  if (!subject || !canAccessBranch(context, subject.branchId))
    throw new TimetableNotFoundError();
  return db.transaction(async (tx) => {
    const [{ next }] = (await tx
      .select({
        next: sql<number>`coalesce(max(${unit.sortOrder}) + 1, 0)::int`,
      })
      .from(unit)
      .where(
        and(
          eq(unit.tenantId, context.tenantId),
          eq(unit.subjectId, subject.id),
        ),
      )) as [{ next: number }];
    const [row] = await tx
      .insert(unit)
      .values({
        tenantId: context.tenantId,
        subjectId: subject.id,
        branchProgramId: subject.branchProgramId,
        title: data.title,
        sortOrder: Math.min(next, 1000),
        createdByUserId: context.userId,
      })
      .returning({ id: unit.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "syllabus_unit.created",
      resourceType: "syllabus_unit",
      resourceId: row!.id,
      newValues: { subjectId: subject.id, title: data.title },
      requestId: context.requestId ?? null,
    });
    return { id: row!.id };
  });
}

export type SubjectSyllabus = {
  subjectId: string;
  subjectName: string;
  units: { id: string; title: string }[];
};

/** Subjects in the planner's branches with their units, for the syllabus screen. */
export async function listSyllabi(
  db: Database,
  context: AccessContext,
): Promise<SubjectSyllabus[]> {
  if (!can(context, "syllabus.manage")) return [];
  const subjects = (
    await db
      .select({ id: subj.id, name: subj.name, branchId: subj.branchId })
      .from(subj)
      .where(and(eq(subj.tenantId, context.tenantId), isNull(subj.archivedAt)))
      .orderBy(asc(subj.sortOrder), asc(subj.name))
  ).filter((s) => canAccessBranch(context, s.branchId));
  if (subjects.length === 0) return [];
  const units = await db
    .select({ id: unit.id, title: unit.title, subjectId: unit.subjectId })
    .from(unit)
    .where(
      and(
        eq(unit.tenantId, context.tenantId),
        isNull(unit.archivedAt),
        inArray(
          unit.subjectId,
          subjects.map((s) => s.id),
        ),
      ),
    )
    .orderBy(asc(unit.sortOrder), asc(unit.createdAt));
  const b = schema.branches;
  const branchNames = new Map(
    (
      await db
        .select({ id: b.id, name: b.name })
        .from(b)
        .where(eq(b.tenantId, context.tenantId))
    ).map((r) => [r.id, r.name]),
  );
  return subjects.map((s) => ({
    subjectId: s.id,
    subjectName: `${s.name} (${branchNames.get(s.branchId) ?? ""})`,
    units: units
      .filter((u) => u.subjectId === s.id)
      .map((u) => ({ id: u.id, title: u.title })),
  }));
}

/** May this person record progress for this subject in this group today? */
async function mayRecord(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
  subjectId: string,
  day: string,
) {
  return (
    can(context, "syllabus.progress") &&
    (await canTeachGroup(db, context, { ...group, subjectId }, day))
  );
}

/** Sets where a class or batch is with a unit. Only a current teacher of the group and subject may. */
export async function recordLessonProgress(
  db: Database,
  context: AccessContext,
  input: z.input<typeof progressSchema>,
): Promise<void> {
  assertCan(context, "syllabus.progress");
  const data = progressSchema.parse(input);
  const [u] = await db
    .select({
      id: unit.id,
      subjectId: unit.subjectId,
      branchProgramId: unit.branchProgramId,
    })
    .from(unit)
    .where(
      and(
        eq(unit.tenantId, context.tenantId),
        eq(unit.id, data.unitId),
        isNull(unit.archivedAt),
      ),
    );
  const info = await loadAttendanceGroup(db, context.tenantId, data.group);
  if (!u || !info || info.branchProgramId !== u.branchProgramId)
    throw new TimetableNotFoundError();
  const today = await institutionToday(db, context.tenantId);
  if (!(await mayRecord(db, context, data.group, u.subjectId, today)))
    throw new TimetableNotFoundError();
  const values = {
    status: data.status as LessonProgressStatus,
    note: data.note ?? null,
    updatedByUserId: context.userId,
    completedOn: data.status === "completed" ? today : null,
  };
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(prog)
      .values({
        tenantId: context.tenantId,
        unitId: u.id,
        subjectId: u.subjectId,
        branchProgramId: info.branchProgramId,
        branchId: info.branchId,
        sectionId: "sectionId" in data.group ? data.group.sectionId : null,
        batchId: "batchId" in data.group ? data.group.batchId : null,
        ...values,
      })
      .onConflictDoUpdate({
        target: [prog.tenantId, prog.unitId, prog.sectionId, prog.batchId],
        set: values,
      })
      .returning({ id: prog.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "lesson_progress.recorded",
      resourceType: "lesson_progress",
      resourceId: row!.id,
      newValues: { unitId: u.id, group: info.key, status: data.status },
      requestId: context.requestId ?? null,
    });
  });
}

export type GroupProgress = {
  groupKey: string;
  groupLabel: string;
  subjects: {
    subjectId: string;
    subjectName: string;
    canRecord: boolean;
    completed: number;
    total: number;
    units: {
      id: string;
      title: string;
      status: LessonProgressStatus;
      note: string | null;
      completedOn: string | null;
    }[];
  }[];
};

/**
 * A class's or batch's progress through every subject that has units. Planners in the branch and the group's teachers
 * see it; units without a record count as planned. `canRecord` marks the subjects this person may update.
 */
export async function getGroupProgress(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
): Promise<GroupProgress | null> {
  const parsed = groupSchema.safeParse(group);
  if (!parsed.success) return null;
  const info = await loadAttendanceGroup(db, context.tenantId, parsed.data);
  if (!info) return null;
  const today = await institutionToday(db, context.tenantId);
  const plans =
    can(context, "syllabus.manage") && canAccessBranch(context, info.branchId);
  const teaches =
    can(context, "syllabus.progress") &&
    (await canTeachGroup(db, context, parsed.data, today));
  if (!plans && !teaches) return null;
  const units = await db
    .select({
      id: unit.id,
      title: unit.title,
      subjectId: unit.subjectId,
      subjectName: subj.name,
      status: prog.status,
      note: prog.note,
      completedOn: prog.completedOn,
    })
    .from(unit)
    .innerJoin(
      subj,
      and(eq(subj.tenantId, unit.tenantId), eq(subj.id, unit.subjectId)),
    )
    .leftJoin(
      prog,
      and(
        eq(prog.tenantId, unit.tenantId),
        eq(prog.unitId, unit.id),
        "sectionId" in parsed.data
          ? eq(prog.sectionId, parsed.data.sectionId)
          : eq(prog.batchId, parsed.data.batchId),
      ),
    )
    .where(
      and(
        eq(unit.tenantId, context.tenantId),
        eq(unit.branchProgramId, info.branchProgramId),
        isNull(unit.archivedAt),
        isNull(subj.archivedAt),
      ),
    )
    .orderBy(
      asc(subj.sortOrder),
      asc(subj.name),
      asc(unit.sortOrder),
      asc(unit.createdAt),
    );
  const bySubject = new Map<string, GroupProgress["subjects"][number]>();
  for (const u of units) {
    let s = bySubject.get(u.subjectId);
    if (!s) {
      s = {
        subjectId: u.subjectId,
        subjectName: u.subjectName,
        canRecord:
          teaches &&
          (await mayRecord(db, context, parsed.data, u.subjectId, today)),
        completed: 0,
        total: 0,
        units: [],
      };
      bySubject.set(u.subjectId, s);
    }
    const status = (u.status ?? "planned") as LessonProgressStatus;
    s.total += 1;
    if (status === "completed") s.completed += 1;
    s.units.push({
      id: u.id,
      title: u.title,
      status,
      note: u.note ?? null,
      completedOn: u.completedOn ?? null,
    });
  }
  // A course's batches only follow the subjects linked to the course.
  if (info.courseId) {
    const ccs = schema.coachingCourseSubjects;
    const linked = new Set(
      (
        await db
          .select({ subjectId: ccs.subjectId })
          .from(ccs)
          .where(
            and(
              eq(ccs.tenantId, context.tenantId),
              eq(ccs.courseId, info.courseId),
            ),
          )
      ).map((r) => r.subjectId),
    );
    for (const id of [...bySubject.keys()])
      if (!linked.has(id)) bySubject.delete(id);
  }
  return {
    groupKey: info.key,
    groupLabel: info.label,
    subjects: [...bySubject.values()],
  };
}
