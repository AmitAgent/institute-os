import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lte,
  ne,
  or,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import type { TeacherAssignmentKind } from "@/lib/db/schema/staff";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { todayInTimezone } from "@/modules/academics-school/format";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
  lockUsablePair,
} from "@/modules/academics-school/shared";
import { PairUnavailableError } from "@/modules/academics-school/errors";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AssignmentAlreadyEndedError,
  AssignmentOverlapError,
  ClassTeacherTakenError,
  InvalidEndDateError,
  NoStaffAssignmentError,
  StaffAssignmentNotFoundError,
  StaffUnavailableError,
  TeachingGroupUnavailableError,
  TeachingSubjectMismatchError,
} from "./errors";
import {
  endAssignmentSchema,
  idSchema,
  staffAssignmentSchema,
  teacherAssignmentSchema,
  type StaffAssignmentInput,
  type TeacherAssignmentInput,
} from "./validators";

/**
 * Staff and teacher assignments (Phase 14B.1, README §12.2, ADR-0016).
 *
 * - A STAFF assignment says a person works at one branch-program pair for a date range. It needs `staff.manage` and
 *   access to that branch. A teacher in two branches has two rows.
 * - A TEACHER assignment says what they teach: class teacher of a section, or a subject in a section or a batch. It
 *   needs `academics.manage` and `staff.read` and access to the GROUP's branch (not the staff member's home branch, so
 *   a principal can assign a visiting teacher). The person must hold a staff assignment for the group's pair that
 *   covers the start date.
 * - Dates are whole days in the institute's time zone; `ends_on` is the last day, inclusive. Ending sets `ends_on`
 *   and nothing is deleted; the database freezes ended rows.
 * - The institute, branch, program and course always come from the server, never from input.
 */
const sa = schema.staffAssignments;
const ta = schema.teacherAssignments;
const st = schema.staff;

export type StaffAssignmentView = {
  id: string;
  staffId: string;
  branchProgramId: string;
  branchId: string;
  branchName: string;
  programName: string;
  startsOn: string;
  endsOn: string | null;
};

export type TeacherAssignmentView = {
  id: string;
  staffId: string;
  staffName: string;
  kind: TeacherAssignmentKind;
  branchId: string;
  sectionId: string | null;
  batchId: string | null;
  subjectId: string | null;
  subjectName: string | null;
  /** The class, section and academic year, or the course and batch, as one line of text. */
  groupLabel: string;
  startsOn: string;
  endsOn: string | null;
};

/** Today in the institute's own time zone, as YYYY-MM-DD. */
export async function institutionToday(
  db: Database | DbTransaction,
  tenantId: string,
  now: Date = new Date(),
): Promise<string> {
  const [settings] = await db
    .select({ timezone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));
  return todayInTimezone(now, settings?.timezone ?? "UTC");
}

/** SQL: the row's [starts_on, ends_on] range overlaps [startsOn, endsOn]. A NULL end means "no end". */
function overlaps(
  columns: { startsOn: AnyPgColumn; endsOn: AnyPgColumn },
  startsOn: string,
  endsOn: string | null,
): SQL {
  const rowEndsAfterStart = or(
    isNull(columns.endsOn),
    gte(columns.endsOn, startsOn),
  ) as SQL;
  return endsOn === null
    ? rowEndsAfterStart
    : (and(rowEndsAfterStart, lte(columns.startsOn, endsOn)) as SQL);
}

/** Locks a staff record (serializing assignment changes for that person) and checks it can take new work. */
async function lockCurrentStaff(
  tx: DbTransaction,
  context: AccessContext,
  staffId: string,
) {
  const [row] = await tx
    .select({
      id: st.id,
      archivedAt: st.archivedAt,
      employmentStatus: st.employmentStatus,
    })
    .from(st)
    .where(and(eq(st.tenantId, context.tenantId), eq(st.id, staffId)))
    .for("update");
  if (!row || row.archivedAt || row.employmentStatus === "left") {
    throw new StaffUnavailableError();
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------------------------
// Staff assignments (branch and program)

export async function assignStaffToBranchProgram(
  db: Database,
  context: AccessContext,
  input: StaffAssignmentInput,
): Promise<{ id: string }> {
  assertCan(context, "staff.manage");
  const data = staffAssignmentSchema.parse(input);
  const endsOn = data.endsOn ?? null;
  try {
    return await db.transaction(async (tx) => {
      const pair = await lockUsablePair(tx, context, data.branchProgramId);
      await lockCurrentStaff(tx, context, data.staffId);
      const [clash] = await tx
        .select({ id: sa.id })
        .from(sa)
        .where(
          and(
            eq(sa.tenantId, context.tenantId),
            eq(sa.staffId, data.staffId),
            eq(sa.branchProgramId, pair.id),
            overlaps(sa, data.startsOn, endsOn),
          ),
        )
        .limit(1);
      if (clash) throw new AssignmentOverlapError();
      const [row] = await tx
        .insert(sa)
        .values({
          tenantId: context.tenantId,
          staffId: data.staffId,
          branchProgramId: pair.id,
          branchId: pair.branchId,
          startsOn: data.startsOn,
          endsOn,
          createdByUserId: context.userId,
        })
        .returning({ id: sa.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "staff_assignment.created",
        resourceType: "staff",
        resourceId: data.staffId,
        newValues: {
          assignmentId: row!.id,
          branchProgramId: pair.id,
          startsOn: data.startsOn,
          endsOn,
        },
      });
      return { id: row!.id };
    });
  } catch (error) {
    if (error instanceof PairUnavailableError) {
      throw new TeachingGroupUnavailableError();
    }
    if (isUniqueViolation(error, "staff_assignments_open_key")) {
      throw new AssignmentOverlapError();
    }
    throw error;
  }
}

export async function listStaffAssignments(
  db: Database,
  context: AccessContext,
  staffId: string,
  options: { includeEnded?: boolean; on?: string } = {},
): Promise<StaffAssignmentView[]> {
  assertCan(context, "staff.read");
  const id = idSchema.safeParse(staffId);
  if (!id.success) return [];
  const today = options.on ?? (await institutionToday(db, context.tenantId));
  return db
    .select({
      id: sa.id,
      staffId: sa.staffId,
      branchProgramId: sa.branchProgramId,
      branchId: sa.branchId,
      branchName: schema.branches.name,
      programName: schema.programs.name,
      startsOn: sa.startsOn,
      endsOn: sa.endsOn,
    })
    .from(sa)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, sa.tenantId),
        eq(schema.branches.id, sa.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, sa.tenantId),
        eq(schema.branchPrograms.id, sa.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, sa.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    )
    .where(
      and(
        eq(sa.tenantId, context.tenantId),
        eq(sa.staffId, id.data),
        branchVisibility(context, sa.branchId),
        options.includeEnded
          ? undefined
          : or(isNull(sa.endsOn), gte(sa.endsOn, today)),
      ),
    )
    .orderBy(asc(schema.branches.name), desc(sa.startsOn));
}

/** Shared by both kinds of assignment: lock the row, check scope, and set its last day. */
async function endAssignment(
  db: Database,
  context: AccessContext,
  table: typeof sa | typeof ta,
  assignmentId: string,
  input: { endsOn?: string },
  action: string,
): Promise<{ change: "ended"; endsOn: string }> {
  const id = idSchema.safeParse(assignmentId);
  if (!id.success) throw new StaffAssignmentNotFoundError();
  const data = endAssignmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: table.id,
        staffId: table.staffId,
        branchId: table.branchId,
        startsOn: table.startsOn,
        endsOn: table.endsOn,
        endedAt: table.endedAt,
      })
      .from(table)
      .where(and(eq(table.tenantId, context.tenantId), eq(table.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId)) {
      throw new StaffAssignmentNotFoundError();
    }
    if (row.endedAt) throw new AssignmentAlreadyEndedError();
    const endsOn =
      data.endsOn ?? (await institutionToday(tx, context.tenantId));
    if (endsOn < row.startsOn || (row.endsOn !== null && endsOn > row.endsOn)) {
      throw new InvalidEndDateError();
    }
    await tx
      .update(table)
      .set({ endsOn, endedAt: new Date(), endedByUserId: context.userId })
      .where(and(eq(table.tenantId, context.tenantId), eq(table.id, id.data)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action,
      resourceType: "staff",
      resourceId: row.staffId,
      previousValues: { assignmentId: row.id, endsOn: row.endsOn },
      newValues: { assignmentId: row.id, endsOn },
    });
    return { change: "ended" as const, endsOn };
  });
}

export function endStaffAssignment(
  db: Database,
  context: AccessContext,
  assignmentId: string,
  input: { endsOn?: string } = {},
) {
  assertCan(context, "staff.manage");
  return endAssignment(
    db,
    context,
    sa,
    assignmentId,
    input,
    "staff_assignment.ended",
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Teacher assignments (class teacher, subject teacher)

type Group = {
  branchProgramId: string;
  branchId: string;
  sectionId: string | null;
  batchId: string | null;
  courseId: string | null;
};

/** Locks the section or batch (shared) and checks it is usable and in the person's branches. */
async function lockGroup(
  tx: DbTransaction,
  context: AccessContext,
  target: { sectionId?: string | undefined; batchId?: string | undefined },
): Promise<Group> {
  if (target.sectionId) {
    const sec = schema.schoolSections;
    const [row] = await tx
      .select({
        id: sec.id,
        branchProgramId: sec.branchProgramId,
        branchId: sec.branchId,
        archivedAt: sec.archivedAt,
        classArchivedAt: schema.schoolClasses.archivedAt,
      })
      .from(sec)
      .innerJoin(
        schema.schoolClasses,
        and(
          eq(schema.schoolClasses.tenantId, sec.tenantId),
          eq(schema.schoolClasses.id, sec.classId),
        ),
      )
      .where(
        and(eq(sec.tenantId, context.tenantId), eq(sec.id, target.sectionId)),
      )
      .for("share", { of: sec });
    if (
      !row ||
      row.archivedAt ||
      row.classArchivedAt ||
      !canAccessBranch(context, row.branchId)
    ) {
      throw new TeachingGroupUnavailableError();
    }
    return {
      branchProgramId: row.branchProgramId,
      branchId: row.branchId,
      sectionId: row.id,
      batchId: null,
      courseId: null,
    };
  }
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const [row] = await tx
    .select({
      id: bat.id,
      courseId: bat.courseId,
      archivedAt: bat.archivedAt,
      courseArchivedAt: course.archivedAt,
      branchProgramId: course.branchProgramId,
      branchId: course.branchId,
    })
    .from(bat)
    .innerJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(and(eq(bat.tenantId, context.tenantId), eq(bat.id, target.batchId!)))
    .for("share", { of: bat });
  if (
    !row ||
    row.archivedAt ||
    row.courseArchivedAt ||
    !canAccessBranch(context, row.branchId)
  ) {
    throw new TeachingGroupUnavailableError();
  }
  return {
    branchProgramId: row.branchProgramId,
    branchId: row.branchId,
    sectionId: null,
    batchId: row.id,
    courseId: row.courseId,
  };
}

/** The subject must be active, in the group's pair, and (for a batch) linked to the batch's course. */
async function checkSubject(
  tx: DbTransaction,
  context: AccessContext,
  group: Group,
  subjectId: string,
) {
  const s = schema.subjects;
  const [subject] = await tx
    .select({ id: s.id, archivedAt: s.archivedAt, pair: s.branchProgramId })
    .from(s)
    .where(and(eq(s.tenantId, context.tenantId), eq(s.id, subjectId)))
    .for("share");
  if (
    !subject ||
    subject.archivedAt ||
    subject.pair !== group.branchProgramId
  ) {
    throw new TeachingSubjectMismatchError();
  }
  if (group.courseId) {
    const link = schema.coachingCourseSubjects;
    const [linked] = await tx
      .select({ id: link.id })
      .from(link)
      .where(
        and(
          eq(link.tenantId, context.tenantId),
          eq(link.courseId, group.courseId),
          eq(link.subjectId, subjectId),
        ),
      );
    if (!linked) throw new TeachingSubjectMismatchError();
  }
}

export async function assignTeacher(
  db: Database,
  context: AccessContext,
  input: TeacherAssignmentInput,
): Promise<{ id: string }> {
  assertCan(context, "academics.manage");
  assertCan(context, "staff.read");
  const data = teacherAssignmentSchema.parse(input);
  const endsOn = data.endsOn ?? null;
  const subjectId = data.subjectId ?? null;
  try {
    return await db.transaction(async (tx) => {
      const group = await lockGroup(tx, context, data);
      if (subjectId) await checkSubject(tx, context, group, subjectId);
      await lockCurrentStaff(tx, context, data.staffId);

      const [placed] = await tx
        .select({ id: sa.id })
        .from(sa)
        .where(
          and(
            eq(sa.tenantId, context.tenantId),
            eq(sa.staffId, data.staffId),
            eq(sa.branchProgramId, group.branchProgramId),
            lte(sa.startsOn, data.startsOn),
            or(isNull(sa.endsOn), gte(sa.endsOn, data.startsOn)),
          ),
        )
        .limit(1);
      if (!placed) throw new NoStaffAssignmentError();

      const target = group.sectionId
        ? eq(ta.sectionId, group.sectionId)
        : eq(ta.batchId, group.batchId!);
      const [same] = await tx
        .select({ id: ta.id })
        .from(ta)
        .where(
          and(
            eq(ta.tenantId, context.tenantId),
            eq(ta.staffId, data.staffId),
            eq(ta.kind, data.kind),
            target,
            subjectId ? eq(ta.subjectId, subjectId) : isNull(ta.subjectId),
            overlaps(ta, data.startsOn, endsOn),
          ),
        )
        .limit(1);
      if (same) throw new AssignmentOverlapError();
      if (data.kind === "class_teacher") {
        const [taken] = await tx
          .select({ id: ta.id })
          .from(ta)
          .where(
            and(
              eq(ta.tenantId, context.tenantId),
              eq(ta.kind, "class_teacher"),
              target,
              overlaps(ta, data.startsOn, endsOn),
            ),
          )
          .limit(1);
        if (taken) throw new ClassTeacherTakenError();
      }

      const [row] = await tx
        .insert(ta)
        .values({
          tenantId: context.tenantId,
          staffId: data.staffId,
          kind: data.kind,
          branchProgramId: group.branchProgramId,
          branchId: group.branchId,
          sectionId: group.sectionId,
          batchId: group.batchId,
          courseId: group.courseId,
          subjectId,
          startsOn: data.startsOn,
          endsOn,
          createdByUserId: context.userId,
        })
        .returning({ id: ta.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "teacher_assignment.created",
        resourceType: "staff",
        resourceId: data.staffId,
        newValues: {
          assignmentId: row!.id,
          kind: data.kind,
          sectionId: group.sectionId,
          batchId: group.batchId,
          subjectId,
          startsOn: data.startsOn,
          endsOn,
        },
      });
      return { id: row!.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "teacher_assignments_one_class_teacher_key")) {
      throw new ClassTeacherTakenError();
    }
    if (
      isUniqueViolation(
        error,
        "teacher_assignments_open_section_subject_key",
      ) ||
      isUniqueViolation(error, "teacher_assignments_open_batch_subject_key")
    ) {
      throw new AssignmentOverlapError();
    }
    throw error;
  }
}

export function endTeacherAssignment(
  db: Database,
  context: AccessContext,
  assignmentId: string,
  input: { endsOn?: string } = {},
) {
  assertCan(context, "academics.manage");
  return endAssignment(
    db,
    context,
    ta,
    assignmentId,
    input,
    "teacher_assignment.ended",
  );
}

function teacherAssignmentQuery(db: Database) {
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const yr = schema.academicYears;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const subj = schema.subjects;
  return db
    .select({
      id: ta.id,
      staffId: ta.staffId,
      staffName: st.fullName,
      kind: ta.kind,
      branchId: ta.branchId,
      sectionId: ta.sectionId,
      batchId: ta.batchId,
      subjectId: ta.subjectId,
      subjectName: subj.name,
      sectionName: sec.name,
      className: cls.name,
      yearName: yr.name,
      batchName: bat.name,
      courseName: course.name,
      startsOn: ta.startsOn,
      endsOn: ta.endsOn,
    })
    .from(ta)
    .innerJoin(st, and(eq(st.tenantId, ta.tenantId), eq(st.id, ta.staffId)))
    .leftJoin(
      subj,
      and(eq(subj.tenantId, ta.tenantId), eq(subj.id, ta.subjectId)),
    )
    .leftJoin(sec, and(eq(sec.tenantId, ta.tenantId), eq(sec.id, ta.sectionId)))
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(
      yr,
      and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
    )
    .leftJoin(bat, and(eq(bat.tenantId, ta.tenantId), eq(bat.id, ta.batchId)))
    .leftJoin(
      course,
      and(eq(course.tenantId, ta.tenantId), eq(course.id, ta.courseId)),
    );
}

type TeacherRow = Awaited<ReturnType<typeof teacherAssignmentQuery>>[number];

function toView(row: TeacherRow): TeacherAssignmentView {
  const groupLabel = row.sectionId
    ? `${row.className ?? ""} ${row.sectionName ?? ""} (${row.yearName ?? ""})`
    : `${row.courseName ?? ""} – ${row.batchName ?? ""}`;
  return {
    id: row.id,
    staffId: row.staffId,
    staffName: row.staffName,
    kind: row.kind as TeacherAssignmentKind,
    branchId: row.branchId,
    sectionId: row.sectionId,
    batchId: row.batchId,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    groupLabel,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
  };
}

/**
 * Teacher assignments for one staff member, section or batch, in the person's branches. Current ones (not ended
 * before today) unless `includeEnded`. Needs `academics.read` and `staff.read`.
 */
export async function listTeacherAssignments(
  db: Database,
  context: AccessContext,
  filter: { staffId: string } | { sectionId: string } | { batchId: string },
  options: { includeEnded?: boolean; on?: string } = {},
): Promise<TeacherAssignmentView[]> {
  assertCan(context, "academics.read");
  assertCan(context, "staff.read");
  const key =
    "staffId" in filter
      ? filter.staffId
      : "sectionId" in filter
        ? filter.sectionId
        : filter.batchId;
  const id = idSchema.safeParse(key);
  if (!id.success) return [];
  const column =
    "staffId" in filter
      ? ta.staffId
      : "sectionId" in filter
        ? ta.sectionId
        : ta.batchId;
  const today = options.on ?? (await institutionToday(db, context.tenantId));
  const rows = await teacherAssignmentQuery(db)
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(column, id.data),
        branchVisibility(context, ta.branchId),
        options.includeEnded
          ? undefined
          : or(isNull(ta.endsOn), gte(ta.endsOn, today)),
      ),
    )
    .orderBy(asc(st.fullName), desc(ta.startsOn));
  return rows.map(toView);
}

/**
 * The signed-in person's own current teaching assignments (no permission needed beyond membership): what a teacher
 * sees about themselves. Found through the staff record linked to their membership.
 */
export async function listMyTeacherAssignments(
  db: Database,
  context: AccessContext,
  options: { on?: string } = {},
): Promise<TeacherAssignmentView[]> {
  const today = options.on ?? (await institutionToday(db, context.tenantId));
  const rows = await teacherAssignmentQuery(db)
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(st.membershipId, context.membershipId),
        isNull(st.archivedAt),
        or(isNull(ta.endsOn), gte(ta.endsOn, today)),
      ),
    )
    .orderBy(asc(ta.startsOn));
  return rows.map(toView);
}

/**
 * Staff who can be given a teaching assignment in this branch-program pair on `on` (default today): current staff
 * (not archived, not left) with a staff assignment for the pair covering that day. A form choice for the section and
 * batch pages. Needs `academics.manage` and `staff.read`, and access to the pair's branch.
 */
export async function listTeachableStaff(
  db: Database,
  context: AccessContext,
  branchProgramId: string,
  options: { on?: string } = {},
): Promise<{ id: string; fullName: string }[]> {
  assertCan(context, "academics.manage");
  assertCan(context, "staff.read");
  const pairId = idSchema.safeParse(branchProgramId);
  if (!pairId.success) return [];
  const day = options.on ?? (await institutionToday(db, context.tenantId));
  const rows = await db
    .selectDistinct({ id: st.id, fullName: st.fullName })
    .from(st)
    .innerJoin(sa, and(eq(sa.tenantId, st.tenantId), eq(sa.staffId, st.id)))
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        eq(sa.branchProgramId, pairId.data),
        branchVisibility(context, sa.branchId),
        lte(sa.startsOn, day),
        or(isNull(sa.endsOn), gte(sa.endsOn, day)),
      ),
    )
    .orderBy(asc(st.fullName), asc(st.id));
  return rows;
}
