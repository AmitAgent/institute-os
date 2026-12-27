import { compareClassNames } from "@/lib/text";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  AttendanceSessionStatus,
  AttendanceStatus,
} from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  canTeachGroup,
  institutionToday,
  listMyTeacherAssignments,
} from "@/modules/staff";
import { queueAbsenceAlertsOnSubmit } from "./absence-alerts";
import {
  AttendanceFutureDateError,
  AttendanceGroupUnavailableError,
  AttendanceIncompleteError,
  AttendanceNotOnRosterError,
  AttendanceSessionNotFoundError,
  AttendanceSessionSubmittedError,
} from "./errors";
import {
  groupKey,
  idSchema,
  isoDate,
  marksSchema,
  openSessionSchema,
  type AttendanceGroup,
  type AttendanceMark,
  type OpenSessionInput,
} from "./validators";

/**
 * Attendance sessions and marks (Phase 20A.1, ADR-0027).
 *
 * Marking: `attendance.manage` AND the person teaches the group on the session's date (`canTeachGroup`, ADR-0016).
 * Nobody marks outside their own classes and batches, the owner included; the owner corrects instead (20B).
 * Reviewing: `attendance.review` and the group's branch. A teacher reads the sessions of groups they teach.
 *
 * The database (migration 0026) refuses duplicates, deletes, marks from another program and every change to a
 * submitted session; these services check the same things first so the person gets a clear message.
 */
const ses = schema.attendanceSessions;
const rec = schema.attendanceRecords;
const en = schema.studentEnrollments;
const stu = schema.students;
const pl = schema.enrollmentPlacements;
const eba = schema.enrollmentBatchAssignments;
const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const yr = schema.academicYears;
const bat = schema.coachingBatches;
const course = schema.coachingCourses;

export type GroupInfo = {
  key: string;
  group: AttendanceGroup;
  label: string;
  branchProgramId: string;
  branchId: string;
  courseId: string | null;
};

/** The group, if it exists in this institute and is not archived. No permission check. */
export async function loadAttendanceGroup(
  db: DbExecutor,
  tenantId: string,
  group: AttendanceGroup,
): Promise<GroupInfo | null> {
  if ("sectionId" in group) {
    const [row] = await db
      .select({
        branchProgramId: sec.branchProgramId,
        branchId: sec.branchId,
        sectionName: sec.name,
        className: cls.name,
        yearName: yr.name,
      })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .innerJoin(
        yr,
        and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
      )
      .where(
        and(
          eq(sec.tenantId, tenantId),
          eq(sec.id, group.sectionId),
          isNull(sec.archivedAt),
          isNull(cls.archivedAt),
        ),
      );
    if (!row) return null;
    return {
      key: groupKey(group),
      group,
      label: `${row.className} ${row.sectionName} (${row.yearName})`,
      branchProgramId: row.branchProgramId,
      branchId: row.branchId,
      courseId: null,
    };
  }
  const [row] = await db
    .select({
      branchProgramId: course.branchProgramId,
      branchId: course.branchId,
      courseId: course.id,
      batchName: bat.name,
      courseName: course.name,
    })
    .from(bat)
    .innerJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(
      and(
        eq(bat.tenantId, tenantId),
        eq(bat.id, group.batchId),
        isNull(bat.archivedAt),
        isNull(course.archivedAt),
      ),
    );
  if (!row) return null;
  return {
    key: groupKey(group),
    group,
    label: `${row.courseName} – ${row.batchName}`,
    branchProgramId: row.branchProgramId,
    branchId: row.branchId,
    courseId: row.courseId,
  };
}

/** May this person mark this group on this day? */
async function mayMark(
  db: Database,
  context: AccessContext,
  group: AttendanceGroup,
  day: string,
): Promise<boolean> {
  if (!can(context, "attendance.manage")) return false;
  return canTeachGroup(db, context, group, day);
}

export type MyAttendanceGroup = { key: string; label: string };

/** The classes and batches the signed-in person may mark today, from their own teaching assignments. */
export async function listMyAttendanceGroups(
  db: Database,
  context: AccessContext,
): Promise<MyAttendanceGroup[]> {
  if (!can(context, "attendance.manage")) return [];
  const today = await institutionToday(db, context.tenantId);
  const assignments = await listMyTeacherAssignments(db, context, {
    on: today,
  });
  const seen = new Map<string, MyAttendanceGroup>();
  for (const a of assignments) {
    if (a.startsOn > today) continue;
    const group: AttendanceGroup = a.sectionId
      ? { sectionId: a.sectionId }
      : { batchId: a.batchId! };
    const key = groupKey(group);
    if (seen.has(key)) continue;
    if (!(await canTeachGroup(db, context, group, today))) continue;
    seen.set(key, { key, label: a.groupLabel });
  }
  return [...seen.values()].sort((x, y) => compareClassNames(x.label, y.label));
}

/**
 * Opens the draft session for a group, date and label, or returns the one that already exists (two teachers opening
 * the same sitting land on the same session). Refuses future dates and groups the person does not teach that day.
 */
export async function openAttendanceSession(
  db: Database,
  context: AccessContext,
  input: OpenSessionInput,
): Promise<{ id: string; created: boolean }> {
  assertCan(context, "attendance.manage");
  const data = openSessionSchema.parse(input);
  const today = await institutionToday(db, context.tenantId);
  if (data.date > today) throw new AttendanceFutureDateError();
  if (!(await mayMark(db, context, data.group, data.date))) {
    throw new AttendanceGroupUnavailableError();
  }
  const info = await loadAttendanceGroup(db, context.tenantId, data.group);
  if (!info) throw new AttendanceGroupUnavailableError();

  const findExisting = async () => {
    const [row] = await db
      .select({ id: ses.id })
      .from(ses)
      .where(
        and(
          eq(ses.tenantId, context.tenantId),
          "sectionId" in data.group
            ? eq(ses.sectionId, data.group.sectionId)
            : eq(ses.batchId, data.group.batchId),
          eq(ses.sessionDate, data.date),
          eq(ses.sessionLabel, data.label),
        ),
      );
    return row?.id ?? null;
  };
  const existing = await findExisting();
  if (existing) return { id: existing, created: false };
  const [created] = await db
    .insert(ses)
    .values({
      tenantId: context.tenantId,
      branchProgramId: info.branchProgramId,
      branchId: info.branchId,
      sectionId: "sectionId" in data.group ? data.group.sectionId : null,
      batchId: "batchId" in data.group ? data.group.batchId : null,
      courseId: info.courseId,
      sessionDate: data.date,
      sessionLabel: data.label,
      createdByUserId: context.userId,
    })
    .onConflictDoNothing()
    .returning({ id: ses.id });
  if (created) return { id: created.id, created: true };
  // Someone opened it between our look and our insert.
  const raced = await findExisting();
  if (!raced) throw new AttendanceGroupUnavailableError();
  return { id: raced, created: false };
}

type SessionRow = {
  id: string;
  branchProgramId: string;
  branchId: string;
  sectionId: string | null;
  batchId: string | null;
  sessionDate: string;
  sessionLabel: string;
  status: AttendanceSessionStatus;
  submittedAt: Date | null;
};

const sessionColumns = {
  id: ses.id,
  branchProgramId: ses.branchProgramId,
  branchId: ses.branchId,
  sectionId: ses.sectionId,
  batchId: ses.batchId,
  sessionDate: ses.sessionDate,
  sessionLabel: ses.sessionLabel,
  status: ses.status,
  submittedAt: ses.submittedAt,
};

const groupOf = (row: {
  sectionId: string | null;
  batchId: string | null;
}): AttendanceGroup =>
  row.sectionId ? { sectionId: row.sectionId } : { batchId: row.batchId! };

async function findSession(
  db: DbExecutor,
  tenantId: string,
  sessionId: string,
  lock?: "update" | "share",
): Promise<SessionRow | null> {
  const id = idSchema.safeParse(sessionId);
  if (!id.success) return null;
  const query = db
    .select(sessionColumns)
    .from(ses)
    .where(and(eq(ses.tenantId, tenantId), eq(ses.id, id.data)));
  const [row] = lock ? await query.for(lock) : await query;
  return row ? { ...row, status: row.status as AttendanceSessionStatus } : null;
}

export type RosterEntry = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
};

/**
 * Who belongs in the session: the group's CURRENT roster (active enrollments with an open placement in the section,
 * or an open assignment to the batch), plus anyone already marked in it (a student moved after being marked keeps
 * the mark). No permission check: callers check first.
 */
export async function sessionRoster(
  db: DbExecutor,
  tenantId: string,
  session: { id: string; sectionId: string | null; batchId: string | null },
): Promise<RosterEntry[]> {
  const current = session.sectionId
    ? sql`exists (select 1 from ${pl} where ${pl.tenantId} = ${en.tenantId} and ${pl.enrollmentId} = ${en.id}
        and ${pl.sectionId} = ${session.sectionId} and ${pl.endedAt} is null)`
    : sql`exists (select 1 from ${eba} where ${eba.tenantId} = ${en.tenantId} and ${eba.enrollmentId} = ${en.id}
        and ${eba.batchId} = ${session.batchId} and ${eba.endedAt} is null)`;
  const marked = sql`exists (select 1 from ${rec} where ${rec.tenantId} = ${en.tenantId}
    and ${rec.enrollmentId} = ${en.id} and ${rec.sessionId} = ${session.id})`;
  return db
    .select({
      enrollmentId: en.id,
      studentId: stu.id,
      fullName: stu.fullName,
      admissionNumber: stu.admissionNumber,
    })
    .from(en)
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .where(
      and(
        eq(en.tenantId, tenantId),
        or(and(eq(en.status, "active"), current), marked),
      ),
    )
    .orderBy(asc(stu.fullName), asc(en.id))
    .limit(500);
}

export type SheetRow = RosterEntry & {
  recordId: string | null;
  status: AttendanceStatus | null;
};

export type AttendanceSheet = {
  id: string;
  groupKey: string;
  groupLabel: string;
  branchId: string;
  sessionDate: string;
  sessionLabel: string;
  status: AttendanceSessionStatus;
  submittedAt: Date | null;
  /** May the person change marks now (a draft of a group they teach)? */
  canMark: boolean;
  /** May the person correct marks (a submitted session, `attendance.correct`, the branch)? */
  canCorrect: boolean;
  rows: SheetRow[];
  counts: Record<AttendanceStatus, number>;
};

/**
 * Who may READ one session: a teacher of the group on its date, or a reviewer (`attendance.review`) in its branch.
 * Everyone else, and every malformed or foreign id, gets null.
 */
async function readableSession(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<{ session: SessionRow; teaches: boolean } | null> {
  if (!can(context, "attendance.read")) return null;
  const session = await findSession(db, context.tenantId, sessionId);
  if (!session) return null;
  const teaches = await mayMark(
    db,
    context,
    groupOf(session),
    session.sessionDate,
  );
  const reviews =
    can(context, "attendance.review") &&
    canAccessBranch(context, session.branchId);
  if (!teaches && !reviews) return null;
  return { session, teaches };
}

export const emptyCounts = (): Record<AttendanceStatus, number> => ({
  present: 0,
  absent: 0,
  late: 0,
  leave: 0,
});

/** The marking sheet: roster and marks, or null when the person may not see this session. */
export async function getAttendanceSheet(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<AttendanceSheet | null> {
  const found = await readableSession(db, context, sessionId);
  if (!found) return null;
  const { session, teaches } = found;
  const info = await loadAttendanceGroup(
    db,
    context.tenantId,
    groupOf(session),
  );
  const roster = await sessionRoster(db, context.tenantId, session);
  const marks = await db
    .select({ id: rec.id, enrollmentId: rec.enrollmentId, status: rec.status })
    .from(rec)
    .where(
      and(eq(rec.tenantId, context.tenantId), eq(rec.sessionId, session.id)),
    );
  const byEnrollment = new Map(marks.map((m) => [m.enrollmentId, m]));
  const counts = emptyCounts();
  const rows = roster.map((entry) => {
    const mark = byEnrollment.get(entry.enrollmentId);
    if (mark) counts[mark.status as AttendanceStatus] += 1;
    return {
      ...entry,
      recordId: mark?.id ?? null,
      status: (mark?.status ?? null) as AttendanceStatus | null,
    };
  });
  return {
    id: session.id,
    groupKey: groupKey(groupOf(session)),
    groupLabel: info?.label ?? "Archived class or batch",
    branchId: session.branchId,
    sessionDate: session.sessionDate,
    sessionLabel: session.sessionLabel,
    status: session.status,
    submittedAt: session.submittedAt,
    canMark: session.status === "draft" && teaches,
    canCorrect:
      session.status === "submitted" &&
      can(context, "attendance.correct") &&
      canAccessBranch(context, session.branchId),
    rows,
    counts,
  };
}

/**
 * Writes marks into a DRAFT session the person teaches. Each enrollment must be on the session's roster. Locks the
 * session first so a submit cannot slip in between.
 */
async function writeMarks(
  tx: DbExecutor,
  db: Database,
  context: AccessContext,
  sessionId: string,
  marks: AttendanceMark[],
): Promise<{ session: SessionRow; roster: RosterEntry[] }> {
  const session = await findSession(tx, context.tenantId, sessionId, "update");
  if (!session) throw new AttendanceSessionNotFoundError();
  if (!(await mayMark(db, context, groupOf(session), session.sessionDate))) {
    // Same answer as a missing session: a teacher of another group learns nothing.
    throw new AttendanceSessionNotFoundError();
  }
  if (session.status !== "draft") throw new AttendanceSessionSubmittedError();
  const roster = await sessionRoster(tx, context.tenantId, session);
  const onRoster = new Set(roster.map((r) => r.enrollmentId));
  const unique = new Map(marks.map((m) => [m.enrollmentId, m.status]));
  for (const enrollmentId of unique.keys()) {
    if (!onRoster.has(enrollmentId)) throw new AttendanceNotOnRosterError();
  }
  if (unique.size > 0) {
    await tx
      .insert(rec)
      .values(
        [...unique].map(([enrollmentId, status]) => ({
          tenantId: context.tenantId,
          sessionId: session.id,
          enrollmentId,
          branchProgramId: session.branchProgramId,
          branchId: session.branchId,
          status,
          markedByUserId: context.userId,
        })),
      )
      .onConflictDoUpdate({
        target: [rec.tenantId, rec.sessionId, rec.enrollmentId],
        set: {
          status: sql`excluded.status`,
          markedByUserId: sql`excluded.marked_by_user_id`,
          markedAt: sql`now()`,
        },
        setWhere: sql`${rec.status} is distinct from excluded.status`,
      });
  }
  return { session, roster };
}

/** Saves marks without submitting. Unmarked students stay unmarked. */
export async function saveAttendanceDraft(
  db: Database,
  context: AccessContext,
  sessionId: string,
  marks: AttendanceMark[],
): Promise<{ saved: number }> {
  assertCan(context, "attendance.manage");
  const data = marksSchema.parse(marks);
  return db.transaction(async (tx) => {
    await writeMarks(tx, db, context, sessionId, data);
    return { saved: new Set(data.map((m) => m.enrollmentId)).size };
  });
}

/**
 * Saves the given marks and submits the session. Every student on the roster must be marked. After this the
 * session and its marks are frozen (database triggers); only a correction can change a mark.
 */
export async function submitAttendanceSession(
  db: Database,
  context: AccessContext,
  sessionId: string,
  marks: AttendanceMark[] = [],
): Promise<{ counts: Record<AttendanceStatus, number> }> {
  assertCan(context, "attendance.manage");
  const data = marksSchema.parse(marks);
  return db.transaction(async (tx) => {
    const { session, roster } = await writeMarks(
      tx,
      db,
      context,
      sessionId,
      data,
    );
    const saved = await tx
      .select({ enrollmentId: rec.enrollmentId, status: rec.status })
      .from(rec)
      .where(
        and(eq(rec.tenantId, context.tenantId), eq(rec.sessionId, session.id)),
      );
    const markedIds = new Set(saved.map((r) => r.enrollmentId));
    const unmarked = roster.filter(
      (r) => !markedIds.has(r.enrollmentId),
    ).length;
    if (roster.length === 0 || unmarked > 0) {
      throw new AttendanceIncompleteError(unmarked);
    }
    await tx
      .update(ses)
      .set({
        status: "submitted",
        submittedByUserId: context.userId,
        submittedAt: sql`now()`,
      })
      .where(and(eq(ses.tenantId, context.tenantId), eq(ses.id, session.id)));
    const counts = emptyCounts();
    for (const row of saved) counts[row.status as AttendanceStatus] += 1;
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "attendance.submitted",
      resourceType: "attendance_session",
      resourceId: session.id,
      newValues: { ...counts, sessionDate: session.sessionDate },
      requestId: context.requestId ?? null,
    });
    // Phase 39: with the institute's absence mode `auto`, queue the parents' messages now (in a savepoint).
    if (counts.absent > 0) {
      await queueAbsenceAlertsOnSubmit(tx, {
        tenantId: context.tenantId,
        userId: context.userId,
        sessionId: session.id,
      });
    }
    return { counts };
  });
}

export type SessionSummary = {
  id: string;
  groupLabel: string;
  branchId: string;
  branchName: string;
  sessionDate: string;
  sessionLabel: string;
  status: AttendanceSessionStatus;
  submittedAt: Date | null;
  counts: Record<AttendanceStatus, number>;
  corrections: number;
};

export const SESSION_LIST_LIMIT = 200;

function summaryQuery(db: Database) {
  const br = schema.branches;
  const count = (status: AttendanceStatus) =>
    sql<number>`(select count(*)::int from ${rec} where ${rec.tenantId} = ${ses.tenantId} and ${rec.sessionId} = ${ses.id} and ${rec.status} = ${status})`;
  return db
    .select({
      ...sessionColumns,
      branchName: br.name,
      className: cls.name,
      sectionName: sec.name,
      yearName: yr.name,
      courseName: course.name,
      batchName: bat.name,
      present: count("present"),
      absent: count("absent"),
      late: count("late"),
      leave: count("leave"),
      corrections: sql<number>`(select count(*)::int from ${schema.attendanceCorrections} c where c.tenant_id = ${ses.tenantId} and c.session_id = ${ses.id})`,
    })
    .from(ses)
    .innerJoin(br, and(eq(br.tenantId, ses.tenantId), eq(br.id, ses.branchId)))
    .leftJoin(
      sec,
      and(eq(sec.tenantId, ses.tenantId), eq(sec.id, ses.sectionId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(
      yr,
      and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
    )
    .leftJoin(bat, and(eq(bat.tenantId, ses.tenantId), eq(bat.id, ses.batchId)))
    .leftJoin(
      course,
      and(eq(course.tenantId, ses.tenantId), eq(course.id, ses.courseId)),
    );
}

type SummaryRow = Awaited<ReturnType<typeof summaryQuery>>[number];

function toSummary(row: SummaryRow): SessionSummary {
  return {
    id: row.id,
    groupLabel: row.sectionId
      ? `${row.className ?? ""} ${row.sectionName ?? ""} (${row.yearName ?? ""})`
      : `${row.courseName ?? ""} – ${row.batchName ?? ""}`,
    branchId: row.branchId,
    branchName: row.branchName,
    sessionDate: row.sessionDate,
    sessionLabel: row.sessionLabel,
    status: row.status as AttendanceSessionStatus,
    submittedAt: row.submittedAt,
    counts: {
      present: row.present,
      absent: row.absent,
      late: row.late,
      leave: row.leave,
    },
    corrections: row.corrections,
  };
}

/**
 * Recent sessions (drafts and submitted) of the groups the signed-in person teaches today, newest first. A teacher's
 * own list; empty for anyone without teaching assignments.
 */
export async function listMyRecentSessions(
  db: Database,
  context: AccessContext,
  options: { days?: number } = {},
): Promise<SessionSummary[]> {
  const groups = await listMyAttendanceGroups(db, context);
  if (groups.length === 0) return [];
  const sectionIds: string[] = [];
  const batchIds: string[] = [];
  for (const g of groups) {
    const [kind, id] = g.key.split(":");
    (kind === "section" ? sectionIds : batchIds).push(id!);
  }
  const today = await institutionToday(db, context.tenantId);
  const from = shiftDay(today, -(options.days ?? 14));
  const rows = await summaryQuery(db)
    .where(
      and(
        eq(ses.tenantId, context.tenantId),
        gte(ses.sessionDate, from),
        or(
          sectionIds.length ? inArray(ses.sectionId, sectionIds) : sql`false`,
          batchIds.length ? inArray(ses.batchId, batchIds) : sql`false`,
        ),
      ),
    )
    .orderBy(desc(ses.sessionDate), asc(ses.sessionLabel))
    .limit(SESSION_LIST_LIMIT);
  return rows.map(toSummary);
}

/**
 * The owner view (Phase 20B): SUBMITTED sessions between two dates in the person's branches, newest first, with
 * counts and how many corrections each has. Needs `attendance.review`.
 */
export async function listSubmittedSessions(
  db: Database,
  context: AccessContext,
  filters: { from: string; to: string; branchId?: string },
): Promise<SessionSummary[]> {
  assertCan(context, "attendance.review");
  const from = isoDate.safeParse(filters.from);
  const to = isoDate.safeParse(filters.to);
  if (!from.success || !to.success) return [];
  const scope = context.branchScope;
  const branchFilter =
    scope.kind === "all"
      ? undefined
      : scope.branchIds.size === 0
        ? sql`false`
        : inArray(ses.branchId, [...scope.branchIds]);
  const chosen = idSchema.safeParse(filters.branchId);
  const rows = await summaryQuery(db)
    .where(
      and(
        eq(ses.tenantId, context.tenantId),
        eq(ses.status, "submitted"),
        gte(ses.sessionDate, from.data),
        lte(ses.sessionDate, to.data),
        branchFilter,
        chosen.success ? eq(ses.branchId, chosen.data) : undefined,
      ),
    )
    .orderBy(desc(ses.sessionDate), asc(ses.sessionLabel), asc(ses.id))
    .limit(SESSION_LIST_LIMIT);
  return rows.map(toSummary);
}

/** The institute's time zone, for showing submission and correction times. */
export async function attendanceTimeZone(
  db: DbExecutor,
  tenantId: string,
): Promise<string> {
  const [row] = await db
    .select({ timezone: schema.tenantSettings.timezone })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));
  return row?.timezone ?? "Asia/Kolkata";
}

export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Exposed for the correction service. */
export { findSession, groupOf, mayMark };
