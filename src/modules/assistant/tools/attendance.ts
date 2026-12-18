import { sql } from "drizzle-orm";
import { shiftDay } from "@/modules/attendance";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  attendanceByDay,
  missingRegisters as missingReport,
} from "@/modules/reporting";
import { part, table, type AssistantPart, type ToolEnv } from "../answer";
import type { CallOf } from "../choice";
import { branchIn, resolveGroup, resolveStudent } from "../resolve";
import { fill } from "../text";
import {
  dayOf,
  links,
  mondayOf,
  pct,
  rangeOf,
  screenLink,
  type Range,
} from "./common";

/**
 * Attendance tools (Phase 52). Same rule as the dashboard (ADR-0054): submitted registers only; attended = present +
 * late over all marks. Whole-institute and per-student figures need `attendance.review`, in the person's branches.
 */
export async function studentAttendanceStats(
  env: ToolEnv,
  studentId: string,
  range: Range,
) {
  if (!can(env.context, "attendance.review")) throw new AccessDeniedError();
  const rows = await env.db.execute<{ status: string; n: string }>(sql`
    select r.status, count(*)::text as n from attendance_records r
    join attendance_sessions s on s.tenant_id = r.tenant_id and s.id = r.session_id and s.status = 'submitted'
    join student_enrollments e on e.tenant_id = r.tenant_id and e.id = r.enrollment_id
    where r.tenant_id = ${env.context.tenantId} and e.student_id = ${studentId}::uuid
      and s.session_date between ${range.from}::date and ${range.to}::date
      and ${branchIn(env.context, sql`r.branch_id`)}
    group by r.status`);
  const by: Record<string, number> = {};
  for (const r of rows.rows) by[r.status] = Number(r.n);
  const marks = Object.values(by).reduce((a, b) => a + b, 0);
  const present = (by.present ?? 0) + (by.late ?? 0);
  return {
    marks,
    present,
    absent: by.absent ?? 0,
    late: by.late ?? 0,
    leave: by.leave ?? 0,
    percent: marks ? Math.round((present * 100) / marks) : null,
  };
}

export async function studentAttendance(
  env: ToolEnv,
  call: CallOf<"studentAttendance">,
): Promise<AssistantPart> {
  const { t } = env;
  const student = await resolveStudent(env, call.args.student);
  const range = rangeOf(env, call.args.period, "this_month");
  const a = await studentAttendanceStats(env, student.id, range);
  return part(call.tool, {
    title: fill(t.studentAttendanceTitle, {
      name: student.label,
      period: range.label,
    }),
    lines: [
      a.marks === 0
        ? t.studentAttendanceNone
        : fill(t.studentAttendanceLine, {
            percent: pct(a.percent),
            present: a.present,
            marks: a.marks,
            absent: a.absent,
            late: a.late,
            leave: a.leave,
          }),
    ],
    source: screenLink(env, "student", { studentId: student.id }),
    facts: { attendancePercent: a.percent ?? 0, absentDays: a.absent },
  });
}

export async function lowAttendance(
  env: ToolEnv,
  call: CallOf<"lowAttendance">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "attendance.review")) throw new AccessDeniedError();
  const below = call.args.below ?? 75;
  const days = call.args.days ?? 30;
  const from = shiftDay(env.today, -(days - 1));
  const group = call.args.group
    ? await resolveGroup(env, call.args.group)
    : null;
  const groupSql = group
    ? "batchId" in group
      ? sql`and s.batch_id = ${group.batchId}::uuid`
      : sql`and s.section_id = ${group.sectionId}::uuid`
    : sql``;
  const rows = await env.db.execute<{
    student_id: string;
    name: string;
    marks: string;
    attended: string;
  }>(sql`
    select st.id as student_id, st.full_name as name, count(*)::text as marks,
      count(*) filter (where r.status in ('present', 'late'))::text as attended
    from attendance_records r
    join attendance_sessions s on s.tenant_id = r.tenant_id and s.id = r.session_id and s.status = 'submitted'
    join student_enrollments e on e.tenant_id = r.tenant_id and e.id = r.enrollment_id
    join students st on st.tenant_id = e.tenant_id and st.id = e.student_id
    where r.tenant_id = ${env.context.tenantId} and s.session_date between ${from}::date and ${env.today}::date
      and ${branchIn(env.context, sql`r.branch_id`)} ${groupSql}
    group by st.id, st.full_name`);
  const low = rows.rows
    .map((r) => ({
      ...r,
      percent: Math.round((Number(r.attended) * 100) / Number(r.marks)),
    }))
    .filter((r) => r.percent < below)
    .sort((a, b) => a.percent - b.percent || a.name.localeCompare(b.name));
  return part(call.tool, {
    title:
      fill(t.lowAttendanceTitle, { below, days }) +
      (group ? ` · ${group.label}` : ""),
    lines: [fill(t.lowAttendanceLine, { count: low.length })],
    table: table(
      [t.col.student, t.col.attendance, t.col.marks],
      low.map((r) => [
        { text: r.name, href: `/admin/students/${r.student_id}` },
        pct(r.percent),
        `${r.attended}/${r.marks}`,
      ]),
      low.length,
    ),
    source: screenLink(env, "attendance", {}, { from, to: env.today }),
    facts: { studentsBelow: low.length },
  });
}

export async function missingRegisters(
  env: ToolEnv,
  call: CallOf<"missingRegisters">,
): Promise<AssistantPart> {
  const { t } = env;
  const day = dayOf(env, call.args.day);
  const rows = await missingReport(env.db, env.context, day, {
    branchId: null,
    programId: null,
  });
  if (!rows) throw new AccessDeniedError();
  return part(call.tool, {
    title: fill(t.missingRegistersTitle, { day }),
    lines: [
      rows.length
        ? fill(t.missingRegistersLine, { count: rows.length })
        : t.missingRegistersNone,
    ],
    table: table(
      [t.col.group, t.col.teacher, t.col.status, t.col.branch],
      rows.map((r) => [
        r.groupName,
        r.teacherName ?? "—",
        r.state === "draft" ? t.registerDraft : t.registerNone,
        r.branchName,
      ]),
      rows.length,
    ),
    source: screenLink(env, "command-centre"),
    facts: { missingRegisters: rows.length },
  });
}

export async function groupAttendanceTrend(
  env: ToolEnv,
  call: CallOf<"groupAttendanceTrend">,
): Promise<AssistantPart> {
  const { t } = env;
  const group = await resolveGroup(env, call.args.group);
  const weekStart = mondayOf(env.today);
  const from = shiftDay(weekStart, -21);
  const daysList = await attendanceByDay(
    env.db,
    env.context,
    { from, to: env.today },
    {
      branchId: null,
      programId: null,
      sectionId: "sectionId" in group ? group.sectionId : null,
      batchId: "batchId" in group ? group.batchId : null,
    },
  );
  if (!daysList) throw new AccessDeniedError();
  const weeks: { start: string; marks: number; weighted: number }[] = [];
  for (let i = 0; i < 4; i++)
    weeks.push({ start: shiftDay(from, i * 7), marks: 0, weighted: 0 });
  for (const d of daysList) {
    if (d.percent === null) continue;
    const w = weeks.findLast((x) => x.start <= d.day);
    if (!w) continue;
    w.marks += d.marks;
    w.weighted += d.percent * d.marks;
  }
  const rows = weeks.map((w) => [
    fill(t.weekOf, { day: w.start }),
    w.marks ? pct(Math.round(w.weighted / w.marks)) : "—",
    String(w.marks),
  ]);
  return part(call.tool, {
    title: fill(t.trendTitle, { group: group.label }),
    lines: [t.trendLine],
    table: table([t.col.week, t.col.attendance, t.col.marks], rows),
    source: screenLink(env, "command-centre"),
    more: links(screenLink(env, "attendance", {}, { from, to: env.today })),
  });
}
