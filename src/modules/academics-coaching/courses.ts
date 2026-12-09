import { and, asc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
  lockUsablePair,
} from "@/modules/academics-school/shared";
import {
  CoachingArchivedError,
  CoachingNotFoundError,
  DuplicateCoachingNameError,
  NotCoachingProgramError,
  SubjectAlreadyLinkedError,
  SubjectMismatchError,
} from "./errors";
import {
  courseSchema,
  idSchema,
  renameCourseSchema,
  type CourseInput,
} from "./validators";

/**
 * Coaching courses (Phase 13A, README §8.2). A course sits under one coaching branch-program pair. Same rules as the
 * school structure: reading needs `academics.read` and shows the person's own branches; changing needs
 * `academics.manage`; the institute always comes from the access context; archiving hides and deletes nothing.
 */
export type CourseView = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  branchProgramId: string;
  programName: string;
  archivedAt: Date | null;
};

export type CourseSubjectView = {
  subjectId: string;
  name: string;
  archivedAt: Date | null;
};

const c = schema.coachingCourses;
const COURSE_NAME_KEY = "coaching_courses_pair_name_lower_key";

function joined(db: Database) {
  return db
    .select({
      id: c.id,
      name: c.name,
      branchId: c.branchId,
      branchName: schema.branches.name,
      branchProgramId: c.branchProgramId,
      programName: schema.programs.name,
      archivedAt: c.archivedAt,
    })
    .from(c)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, c.tenantId),
        eq(schema.branches.id, c.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, c.tenantId),
        eq(schema.branchPrograms.id, c.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, c.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    );
}

export async function createCourse(
  db: Database,
  context: AccessContext,
  input: CourseInput,
) {
  assertCan(context, "academics.manage");
  const data = courseSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const pair = await lockUsablePair(tx, context, data.branchProgramId);
      if (pair.academicModel !== "coaching")
        throw new NotCoachingProgramError();
      const [row] = await tx
        .insert(c)
        .values({
          tenantId: context.tenantId,
          branchId: pair.branchId,
          branchProgramId: pair.id,
          name: data.name,
        })
        .returning();
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "coaching_course.created",
        resourceType: "coaching_course",
        resourceId: row!.id,
        newValues: { name: data.name, branchProgramId: pair.id },
      });
      return row!;
    });
  } catch (error) {
    if (isUniqueViolation(error, COURSE_NAME_KEY))
      throw new DuplicateCoachingNameError("course");
    throw error;
  }
}

export async function listCourses(
  db: Database,
  context: AccessContext,
  options: { branchProgramId?: string; includeArchived?: boolean } = {},
): Promise<CourseView[]> {
  assertCan(context, "academics.read");
  let pairFilter;
  if (options.branchProgramId !== undefined) {
    const id = idSchema.safeParse(options.branchProgramId);
    if (!id.success) return [];
    pairFilter = eq(c.branchProgramId, id.data);
  }
  return joined(db)
    .where(
      and(
        eq(c.tenantId, context.tenantId),
        branchVisibility(context, c.branchId),
        pairFilter,
        options.includeArchived ? undefined : isNull(c.archivedAt),
      ),
    )
    .orderBy(asc(schema.branches.name), asc(c.name));
}

export async function getCourse(
  db: Database,
  context: AccessContext,
  courseId: string,
): Promise<CourseView | null> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(courseId);
  if (!id.success) return null;
  const [row] = await joined(db).where(
    and(
      eq(c.tenantId, context.tenantId),
      eq(c.id, id.data),
      branchVisibility(context, c.branchId),
    ),
  );
  return row ?? null;
}

async function lockCourse(
  tx: DbTransaction,
  context: AccessContext,
  courseId: string,
) {
  const [row] = await tx
    .select()
    .from(c)
    .where(and(eq(c.tenantId, context.tenantId), eq(c.id, courseId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId)) {
    throw new CoachingNotFoundError("course");
  }
  return row;
}

export async function renameCourse(
  db: Database,
  context: AccessContext,
  courseId: string,
  input: { name: string },
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(courseId);
  if (!id.success) throw new CoachingNotFoundError("course");
  const data = renameCourseSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const current = await lockCourse(tx, context, id.data);
      if (current.archivedAt) throw new CoachingArchivedError("course");
      if (current.name === data.name) return { change: "none" as const };
      await tx
        .update(c)
        .set({ name: data.name })
        .where(and(eq(c.tenantId, context.tenantId), eq(c.id, id.data)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "coaching_course.updated",
        resourceType: "coaching_course",
        resourceId: id.data,
        previousValues: { name: current.name },
        newValues: { name: data.name },
      });
      return { change: "updated" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, COURSE_NAME_KEY))
      throw new DuplicateCoachingNameError("course");
    throw error;
  }
}

async function setCourseArchived(
  db: Database,
  context: AccessContext,
  courseId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "academics.manage");
  const id = idSchema.safeParse(courseId);
  if (!id.success) throw new CoachingNotFoundError("course");
  return db.transaction(async (tx) => {
    const current = await lockCourse(tx, context, id.data);
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    if (!archive) await lockUsablePair(tx, context, current.branchProgramId);
    await tx
      .update(c)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(c.tenantId, context.tenantId), eq(c.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "coaching_course.archived" : "coaching_course.restored",
      resourceType: "coaching_course",
      resourceId: id.data,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

export const archiveCourse = (
  db: Database,
  context: AccessContext,
  courseId: string,
) => setCourseArchived(db, context, courseId, true);

export const restoreCourse = (
  db: Database,
  context: AccessContext,
  courseId: string,
) => setCourseArchived(db, context, courseId, false);

/** The Phase 12 subjects a course teaches, in the subject's own order. */
export async function listCourseSubjects(
  db: Database,
  context: AccessContext,
  courseId: string,
): Promise<CourseSubjectView[]> {
  assertCan(context, "academics.read");
  const id = idSchema.safeParse(courseId);
  if (!id.success) return [];
  const link = schema.coachingCourseSubjects;
  const s = schema.subjects;
  return db
    .select({ subjectId: s.id, name: s.name, archivedAt: s.archivedAt })
    .from(link)
    .innerJoin(c, and(eq(c.tenantId, link.tenantId), eq(c.id, link.courseId)))
    .innerJoin(s, and(eq(s.tenantId, link.tenantId), eq(s.id, link.subjectId)))
    .where(
      and(
        eq(link.tenantId, context.tenantId),
        eq(link.courseId, id.data),
        branchVisibility(context, c.branchId),
      ),
    )
    .orderBy(asc(s.sortOrder), asc(s.name));
}

export async function linkSubjectToCourse(
  db: Database,
  context: AccessContext,
  courseId: string,
  subjectId: string,
): Promise<{ change: "linked" }> {
  assertCan(context, "academics.manage");
  const courseKey = idSchema.safeParse(courseId);
  if (!courseKey.success) throw new CoachingNotFoundError("course");
  const subjectKey = idSchema.safeParse(subjectId);
  if (!subjectKey.success) throw new SubjectMismatchError();
  try {
    return await db.transaction(async (tx) => {
      const course = await lockCourse(tx, context, courseKey.data);
      if (course.archivedAt) throw new CoachingArchivedError("course");
      const s = schema.subjects;
      const [subject] = await tx
        .select()
        .from(s)
        .where(and(eq(s.tenantId, context.tenantId), eq(s.id, subjectKey.data)))
        .for("share");
      if (
        !subject ||
        subject.archivedAt ||
        subject.branchProgramId !== course.branchProgramId
      ) {
        throw new SubjectMismatchError();
      }
      await tx.insert(schema.coachingCourseSubjects).values({
        tenantId: context.tenantId,
        courseId: course.id,
        subjectId: subject.id,
        branchProgramId: course.branchProgramId,
      });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "coaching_course.subject_linked",
        resourceType: "coaching_course",
        resourceId: course.id,
        newValues: { subjectId: subject.id, subject: subject.name },
      });
      return { change: "linked" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, "coaching_course_subjects_key"))
      throw new SubjectAlreadyLinkedError();
    throw error;
  }
}

export async function unlinkSubjectFromCourse(
  db: Database,
  context: AccessContext,
  courseId: string,
  subjectId: string,
): Promise<{ change: "unlinked" | "none" }> {
  assertCan(context, "academics.manage");
  const courseKey = idSchema.safeParse(courseId);
  if (!courseKey.success) throw new CoachingNotFoundError("course");
  const subjectKey = idSchema.safeParse(subjectId);
  if (!subjectKey.success) return { change: "none" };
  return db.transaction(async (tx) => {
    const course = await lockCourse(tx, context, courseKey.data);
    if (course.archivedAt) throw new CoachingArchivedError("course");
    const link = schema.coachingCourseSubjects;
    const removed = await tx
      .delete(link)
      .where(
        and(
          eq(link.tenantId, context.tenantId),
          eq(link.courseId, course.id),
          eq(link.subjectId, subjectKey.data),
        ),
      )
      .returning({ id: link.id });
    if (removed.length === 0) return { change: "none" as const };
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "coaching_course.subject_unlinked",
      resourceType: "coaching_course",
      resourceId: course.id,
      previousValues: { subjectId: subjectKey.data },
    });
    return { change: "unlinked" as const };
  });
}
