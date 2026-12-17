import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { can, type AccessContext } from "@/modules/identity-access/policy";
import {
  branchScopeSql,
  programScopeSql,
  type CcFilter,
} from "./command-centre";

/**
 * Chart data for the Command Centre and reports (Phase 45, ADR-0054). Each series needs its module's read permission
 * (null without it), counts only the person's branches, and lists every day or month of the range (zeros included),
 * so a chart never hides a gap. Collections and outstanding come from the finance reports themselves.
 */
export type DayRange = { from: string; to: string };

const days = (range: DayRange): string[] => {
  const out: string[] = [];
  for (
    let d = new Date(`${range.from}T00:00:00Z`);
    d <= new Date(`${range.to}T00:00:00Z`);
    d = new Date(d.getTime() + 86_400_000)
  )
    out.push(d.toISOString().slice(0, 10));
  return out;
};

export const monthsBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m === 13) {
      m = 1;
      y++;
    }
  }
  return out;
};

export type AttendanceDay = {
  day: string;
  marks: number;
  /** Present or late, out of all marks on submitted registers; null on a day with none. */
  percent: number | null;
};

export async function attendanceByDay(
  db: Database,
  context: AccessContext,
  range: DayRange,
  filter: CcFilter & { sectionId?: string | null; batchId?: string | null },
): Promise<AttendanceDay[] | null> {
  if (!can(context, "attendance.review")) return null;
  const r = await db.execute<{
    day: string;
    marks: string;
    attended: string;
  }>(sql`
    select s.session_date::text as day, count(r.id)::text as marks,
      count(r.id) filter (where r.status in ('present', 'late'))::text as attended
    from attendance_sessions s
    join attendance_records r on r.tenant_id = s.tenant_id and r.session_id = s.id
    where s.tenant_id = ${context.tenantId} and s.status = 'submitted'
      and s.session_date between ${range.from}::date and ${range.to}::date
      and ${branchScopeSql(context, filter, sql`s.branch_id`)}
      and ${programScopeSql(filter, sql`s.branch_program_id`)}
      ${filter.sectionId ? sql`and s.section_id = ${filter.sectionId}::uuid` : sql``}
      ${filter.batchId ? sql`and s.batch_id = ${filter.batchId}::uuid` : sql``}
    group by s.session_date`);
  const byDay = new Map(r.rows.map((row) => [row.day, row]));
  return days(range).map((day) => {
    const row = byDay.get(day);
    const marks = Number(row?.marks ?? 0);
    return {
      day,
      marks,
      percent:
        marks === 0 ? null : Math.round((Number(row!.attended) * 100) / marks),
    };
  });
}

export type StrengthRow = {
  branchName: string;
  programName: string;
  active: number;
};

/** Active enrollments now, per branch and program (`students.read`). */
export async function studentStrength(
  db: Database,
  context: AccessContext,
  filter: CcFilter,
): Promise<StrengthRow[] | null> {
  if (!can(context, "students.read")) return null;
  const t = context.tenantId;
  const r = await db.execute<{
    branch: string;
    program: string;
    n: string;
  }>(sql`
    select br.name as branch, pr.name as program, count(*)::text as n
    from student_enrollments en
    join branch_programs bp on bp.tenant_id = en.tenant_id and bp.id = en.branch_program_id
    join branches br on br.tenant_id = bp.tenant_id and br.id = bp.branch_id
    join programs pr on pr.tenant_id = bp.tenant_id and pr.id = bp.program_id
    where en.tenant_id = ${t} and en.status = 'active'
      and ${branchScopeSql(context, filter, sql`en.branch_id`)}
      and ${programScopeSql(filter, sql`en.branch_program_id`)}
    group by br.name, pr.name
    order by br.name, pr.name`);
  return r.rows.map((row) => ({
    branchName: row.branch,
    programName: row.program,
    active: Number(row.n),
  }));
}

/** New enrollments activated per month, every month listed (`students.read`). */
export async function enrollmentsByMonth(
  db: Database,
  context: AccessContext,
  months: { from: string; to: string },
  filter: CcFilter,
): Promise<{ month: string; count: number }[] | null> {
  if (!can(context, "students.read")) return null;
  const t = context.tenantId;
  const r = await db.execute<{ month: string; n: string }>(sql`
    select to_char(en.activated_at at time zone ts.tz, 'YYYY-MM') as month, count(*)::text as n
    from student_enrollments en
    cross join (select coalesce((select timezone from tenant_settings where tenant_id = ${t}), 'UTC') as tz) ts
    where en.tenant_id = ${t} and en.activated_at is not null
      and to_char(en.activated_at at time zone ts.tz, 'YYYY-MM') between ${months.from} and ${months.to}
      and ${branchScopeSql(context, filter, sql`en.branch_id`)}
      and ${programScopeSql(filter, sql`en.branch_program_id`)}
    group by 1`);
  const byMonth = new Map(r.rows.map((row) => [row.month, Number(row.n)]));
  return monthsBetween(months.from, months.to).map((month) => ({
    month,
    count: byMonth.get(month) ?? 0,
  }));
}

export type Funnel = {
  enquiries: number;
  applications: number;
  approved: number;
  enrolled: number;
};

/**
 * Admissions funnel for enquiries and applications started in the range (`admissions.read`): how many applications
 * reached approval, and how many were enrolled. An application without a branch yet counts only for all-branch staff.
 */
export async function admissionsFunnel(
  db: Database,
  context: AccessContext,
  range: DayRange,
  filter: CcFilter,
): Promise<Funnel | null> {
  if (!can(context, "admissions.read")) return null;
  const t = context.tenantId;
  const allScope = context.branchScope.kind === "all" && !filter.branchId;
  const tz = sql`(select coalesce((select timezone from tenant_settings where tenant_id = ${t}), 'UTC'))`;
  const enquiries = await db.execute<{ n: string }>(sql`
    select count(*)::text as n from admission_enquiries e
    where e.tenant_id = ${t} and e.status <> 'spam'
      and (e.created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
      and ${allScope ? sql`true` : branchScopeSql(context, filter, sql`e.branch_id`)}
      ${filter.programId ? sql`and e.program_id = ${filter.programId}::uuid` : sql``}`);
  const apps = await db.execute<{
    started: string;
    approved: string;
    enrolled: string;
  }>(sql`
    select count(*)::text as started,
      count(*) filter (where a.status in ('approved', 'enrolled'))::text as approved,
      count(*) filter (where a.status = 'enrolled')::text as enrolled
    from admission_applications a
    left join branch_programs bp on bp.tenant_id = a.tenant_id and bp.id = a.branch_program_id
    where a.tenant_id = ${t}
      and (a.created_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
      and ${allScope ? sql`true` : branchScopeSql(context, filter, sql`a.branch_id`)}
      ${filter.programId ? sql`and bp.program_id = ${filter.programId}::uuid` : sql``}`);
  return {
    enquiries: Number(enquiries.rows[0]?.n ?? 0),
    applications: Number(apps.rows[0]?.started ?? 0),
    approved: Number(apps.rows[0]?.approved ?? 0),
    enrolled: Number(apps.rows[0]?.enrolled ?? 0),
  };
}
