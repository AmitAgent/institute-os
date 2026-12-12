import { and, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
} from "@/lib/db/schema/attendance";
import { branchVisibility } from "@/modules/academics-school/shared";
import { todayInInstitute } from "@/modules/finance/invoices";
import {
  AccessDeniedError,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * The owner dashboard (Phase 28, README §18). Every number is computed from the stored rows on each request, never
 * stored or estimated, and carries its date range and whether it is live (as of now) or historical (a past range).
 * Each metric asks for the same permission as the module it comes from, and a person limited to some branches sees
 * only those branches. A branch or program filter narrows the scope; it never widens it.
 */

export const MAX_DASHBOARD_DAYS = 93;

export type DashboardFilter = {
  from: string;
  to: string;
  branchId: string | null;
  programId: string | null;
};

export class DashboardRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DashboardRangeError";
  }
}

const isoDay = z.iso.date();
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/**
 * Reads the filter from query-string values. Default range: the 1st of this month to today (institute time). A branch
 * the person cannot see is refused (not silently dropped); an unknown program id simply matches nothing.
 */
export function parseDashboardFilter(
  context: AccessContext,
  raw: { from?: string; to?: string; branch?: string; program?: string },
  today: string,
): DashboardFilter {
  const from = raw.from ? isoDay.safeParse(raw.from) : null;
  const to = raw.to ? isoDay.safeParse(raw.to) : null;
  if ((from && !from.success) || (to && !to.success))
    throw new DashboardRangeError("Dates must be real days (YYYY-MM-DD).");
  const range = {
    from: from?.data ?? `${today.slice(0, 7)}-01`,
    to: to?.data ?? today,
  };
  if (range.from > range.to)
    throw new DashboardRangeError("The start date is after the end date.");
  if (dayNumber(range.to) - dayNumber(range.from) + 1 > MAX_DASHBOARD_DAYS)
    throw new DashboardRangeError(`Choose at most ${MAX_DASHBOARD_DAYS} days.`);
  const branch = raw.branch ? z.uuid().safeParse(raw.branch) : null;
  const program = raw.program ? z.uuid().safeParse(raw.program) : null;
  if (branch && (!branch.success || !canAccessBranch(context, branch.data)))
    throw new AccessDeniedError();
  return {
    ...range,
    branchId: branch?.success ? branch.data : null,
    programId: program?.success ? program.data : null,
  };
}

/** Live: the range ends today (or later); historical: it ended before today. */
export type Freshness = "live" | "historical";
export const freshness = (filter: DashboardFilter, today: string): Freshness =>
  filter.to >= today ? "live" : "historical";

/** Branch scope plus the branch filter, on one branch column. */
export function scopeSql(
  context: AccessContext,
  filter: Pick<DashboardFilter, "branchId">,
  branchColumn: AnyPgColumn,
): SQL {
  return (
    and(
      branchVisibility(context, branchColumn),
      filter.branchId ? eq(branchColumn, filter.branchId) : undefined,
    ) ?? sql`true`
  );
}

/** The program filter through a branch-program pair column. */
export function programSql(
  filter: Pick<DashboardFilter, "programId">,
  pairColumn: AnyPgColumn,
): SQL {
  const bp = schema.branchPrograms;
  return filter.programId
    ? sql`${pairColumn} in (select ${bp.id} from ${bp} where ${bp.programId} = ${filter.programId})`
    : sql`true`;
}

export async function dashboardToday(
  db: Database,
  context: AccessContext,
): Promise<string> {
  return todayInInstitute(db, context.tenantId);
}

// ------------------------------------------------------------- students

export type StudentMetrics = {
  /** Distinct students with at least one active enrollment, now. Always live. */
  activeStudents: number;
  activeEnrollments: number;
  /** Enrollments activated in the range (institute days). */
  newEnrollments: number;
  /** Enrollments that left the active state in the range (withdrawn or completed). */
  leftEnrollments: number;
};

/** Student numbers (`students.read`). */
export async function studentMetrics(
  db: Database,
  context: AccessContext,
  filter: DashboardFilter,
): Promise<StudentMetrics> {
  if (!context.permissions.has("students.read")) throw new AccessDeniedError();
  const e = schema.studentEnrollments;
  const h = schema.enrollmentHistory;
  const tz = sql`(select ${schema.tenantSettings.timezone} from ${schema.tenantSettings} where ${schema.tenantSettings.tenantId} = ${context.tenantId})`;
  const where = and(
    eq(e.tenantId, context.tenantId),
    scopeSql(context, filter, e.branchId),
    programSql(filter, e.branchProgramId),
  );
  const [row] = await db
    .select({
      students: sql<string>`count(distinct ${e.studentId}) filter (where ${e.status} = 'active')::text`,
      active: sql<string>`count(*) filter (where ${e.status} = 'active')::text`,
      added: sql<string>`count(*) filter (where (${e.activatedAt} at time zone ${tz})::date between ${filter.from}::date and ${filter.to}::date)::text`,
    })
    .from(e)
    .where(where);
  // Enrollments whose history records leaving (withdrawn or completed) on a day in the range. A join, not a correlated
  // subquery: inside a one-table select Drizzle leaves the outer columns unqualified.
  const [left] = await db
    .select({ n: sql<string>`count(distinct ${e.id})::text` })
    .from(h)
    .innerJoin(e, and(eq(e.tenantId, h.tenantId), eq(e.id, h.enrollmentId)))
    .where(
      and(
        where,
        sql`${h.toStatus} in ('withdrawn', 'completed')`,
        sql`(${h.createdAt} at time zone ${tz})::date between ${filter.from}::date and ${filter.to}::date`,
      ),
    );
  return {
    activeStudents: Number(row?.students ?? 0),
    activeEnrollments: Number(row?.active ?? 0),
    newEnrollments: Number(row?.added ?? 0),
    leftEnrollments: Number(left?.n ?? 0),
  };
}

// ----------------------------------------------------------- attendance

export type AttendanceMetrics = {
  /** Submitted sessions dated in the range. Drafts are not counted: they are not final. */
  sessions: number;
  marks: Record<AttendanceStatus, number>;
  totalMarks: number;
  /** Present + late over all marks, as a whole percent; null when nothing was marked. */
  attendedPercent: number | null;
  /** Draft sessions dated in the range that nobody has submitted yet. */
  draftSessions: number;
};

/** Attendance in the range (`attendance.review`), from submitted sessions only. */
export async function attendanceMetrics(
  db: Database,
  context: AccessContext,
  filter: DashboardFilter,
): Promise<AttendanceMetrics> {
  if (!context.permissions.has("attendance.review"))
    throw new AccessDeniedError();
  const s = schema.attendanceSessions;
  const r = schema.attendanceRecords;
  const inRange = and(
    eq(s.tenantId, context.tenantId),
    gte(s.sessionDate, filter.from),
    lte(s.sessionDate, filter.to),
    scopeSql(context, filter, s.branchId),
    programSql(filter, s.branchProgramId),
  );
  const [sessions] = await db
    .select({
      submitted: sql<string>`count(*) filter (where ${s.status} = 'submitted')::text`,
      drafts: sql<string>`count(*) filter (where ${s.status} = 'draft')::text`,
    })
    .from(s)
    .where(inRange);
  const counts = await db
    .select({ status: r.status, n: sql<string>`count(*)::text` })
    .from(r)
    .innerJoin(s, and(eq(s.tenantId, r.tenantId), eq(s.id, r.sessionId)))
    .where(and(inRange, eq(s.status, "submitted")))
    .groupBy(r.status);
  const marks = Object.fromEntries(
    ATTENDANCE_STATUSES.map((status) => [
      status,
      Number(counts.find((c) => c.status === status)?.n ?? 0),
    ]),
  ) as Record<AttendanceStatus, number>;
  const totalMarks = Object.values(marks).reduce((a, b) => a + b, 0);
  return {
    sessions: Number(sessions?.submitted ?? 0),
    draftSessions: Number(sessions?.drafts ?? 0),
    marks,
    totalMarks,
    attendedPercent:
      totalMarks === 0
        ? null
        : Math.round(((marks.present + marks.late) * 100) / totalMarks),
  };
}

/** Branches and programs the person may filter by. */
export async function dashboardFilterOptions(
  db: Database,
  context: AccessContext,
) {
  const b = schema.branches;
  const p = schema.programs;
  const bp = schema.branchPrograms;
  const branches = await db
    .select({ id: b.id, name: b.name })
    .from(b)
    .where(
      and(
        eq(b.tenantId, context.tenantId),
        branchVisibility(context, b.id) ?? sql`true`,
      ),
    )
    .orderBy(b.name);
  const programs = await db
    .selectDistinct({ id: p.id, name: p.name })
    .from(p)
    .innerJoin(bp, and(eq(bp.tenantId, p.tenantId), eq(bp.programId, p.id)))
    .where(
      and(
        eq(p.tenantId, context.tenantId),
        branchVisibility(context, bp.branchId) ?? sql`true`,
      ),
    )
    .orderBy(p.name);
  return { branches, programs };
}
