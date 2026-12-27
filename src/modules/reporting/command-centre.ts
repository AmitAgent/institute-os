import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { listDueFollowups } from "@/modules/family-desk/followups";
import { listFamilyRequests } from "@/modules/family-desk/requests";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  leaveCover,
  listLeave,
  staffAttendanceRegister,
} from "@/modules/staff/leave";
import { shiftDay } from "@/modules/attendance";

/**
 * The owner's Command Centre (Phase 45, ADR-0054). Live, labelled figures from recorded rows, each linking to its
 * records. Opening it needs `reports.view`; EVERY card also needs the permission of the module behind it (null when
 * missing) and counts only the person's branches, so nothing here shows more than the person could already see.
 * Nothing is estimated or stored.
 */
export type CcFilter = { branchId: string | null; programId: string | null };

/** SQL: the branch column is in my scope and matches the branch filter. */
export function branchScopeSql(
  context: AccessContext,
  filter: Pick<CcFilter, "branchId">,
  column: SQL,
): SQL {
  const scope = context.branchScope;
  const inScope =
    scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`false`
        : sql`${column} in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  return filter.branchId
    ? sql`(${inScope} and ${column} = ${filter.branchId}::uuid)`
    : inScope;
}

/** SQL: the branch-program pair column belongs to the program filter. */
export function programScopeSql(
  filter: Pick<CcFilter, "programId">,
  pairColumn: SQL,
): SQL {
  return filter.programId
    ? sql`${pairColumn} in (select id from branch_programs where program_id = ${filter.programId}::uuid)`
    : sql`true`;
}

const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

export type MissingRegister = {
  sectionId: string | null;
  batchId: string | null;
  groupName: string;
  branchName: string;
  teacherName: string | null;
  state: "none" | "draft";
};

/**
 * Classes and batches with published timetable periods on `day` whose attendance register for that day is not
 * submitted (`attendance.review`). The teacher is the class teacher for a section, or the first period's teacher.
 */
export async function missingRegisters(
  db: Database,
  context: AccessContext,
  day: string,
  filter: CcFilter,
): Promise<MissingRegister[] | null> {
  if (!can(context, "attendance.review")) return null;
  const t = context.tenantId;
  const result = await db.execute<{
    section_id: string | null;
    batch_id: string | null;
    group_name: string;
    branch_name: string;
    teacher_name: string | null;
    state: number | null;
  }>(sql`
    with groups as (
      select s.section_id, s.batch_id, s.branch_id, min(s.starts_at) as first_at
      from timetable_slots s
      where s.tenant_id = ${t} and s.status = 'published' and s.weekday = ${isoWeekday(day)}
        and ${branchScopeSql(context, filter, sql`s.branch_id`)}
        and ${programScopeSql(filter, sql`s.branch_program_id`)}
      group by s.section_id, s.batch_id, s.branch_id
    )
    select g.section_id, g.batch_id, br.name as branch_name,
      coalesce(c.name || ' ' || sec.name, b.name) as group_name,
      coalesce(
        (select st.full_name from teacher_assignments ta join staff st on st.tenant_id = ta.tenant_id and st.id = ta.staff_id
          where ta.tenant_id = ${t} and ta.section_id = g.section_id and ta.kind in ('class_teacher', 'substitute')
            and ta.subject_id is null and ta.starts_on <= ${day}::date and (ta.ends_on is null or ta.ends_on >= ${day}::date)
          order by (ta.kind = 'substitute') desc limit 1),
        (select st.full_name from timetable_slots s2 join staff st on st.tenant_id = s2.tenant_id and st.id = s2.staff_id
          where s2.tenant_id = ${t} and s2.status = 'published' and s2.weekday = ${isoWeekday(day)}
            and (s2.section_id = g.section_id or s2.batch_id = g.batch_id)
          order by s2.starts_at limit 1)
      ) as teacher_name,
      (select max(case when a.status = 'submitted' then 2 else 1 end) from attendance_sessions a
        where a.tenant_id = ${t} and a.session_date = ${day}::date
          and (a.section_id = g.section_id or a.batch_id = g.batch_id)) as state
    from groups g
    join branches br on br.tenant_id = ${t} and br.id = g.branch_id
    left join school_sections sec on sec.tenant_id = ${t} and sec.id = g.section_id
    left join school_classes c on c.tenant_id = ${t} and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = ${t} and b.id = g.batch_id
    order by br.name, c.sort_order, group_name`);
  return result.rows
    .filter((r) => Number(r.state ?? 0) < 2)
    .map((r) => ({
      sectionId: r.section_id,
      batchId: r.batch_id,
      groupName: r.group_name,
      branchName: r.branch_name,
      teacherName: r.teacher_name,
      state: r.state === null ? "none" : "draft",
    }));
}

export type MissingMarks = {
  examinationName: string;
  subjectName: string;
  groupName: string;
  heldOn: string;
  teacherName: string | null;
  state: "none" | "draft";
};

/**
 * Papers held in the last 60 days whose marks for a section or batch are not submitted (`exams.read`), with the
 * subject teacher. A school exam expects every section of its class and year; a coaching exam its batch, or every
 * batch of its course.
 */
export async function missingMarks(
  db: Database,
  context: AccessContext,
  today: string,
  filter: CcFilter,
): Promise<MissingMarks[] | null> {
  if (!can(context, "exams.read")) return null;
  const t = context.tenantId;
  const result = await db.execute<{
    exam_name: string;
    subject_name: string;
    group_name: string;
    held_on: string;
    teacher_name: string | null;
    sheet_status: string | null;
  }>(sql`
    with papers as (
      select es.id as paper_id, es.subject_id, es.held_on, e.name as exam_name, e.class_id, e.academic_year_id,
        e.batch_id, e.course_id
      from examination_subjects es
      join examinations e on e.tenant_id = es.tenant_id and e.id = es.examination_id
      where es.tenant_id = ${t} and es.held_on < ${today}::date and es.held_on >= ${shiftDay(today, -60)}::date
        and e.archived_at is null
        and ${branchScopeSql(context, filter, sql`e.branch_id`)}
        and ${programScopeSql(filter, sql`e.branch_program_id`)}
    ), groups as (
      select p.paper_id, p.subject_id, p.held_on, p.exam_name, sec.id as section_id, null::uuid as batch_id,
        c.name || ' ' || sec.name as group_name, c.sort_order
      from papers p
      join school_sections sec on sec.tenant_id = ${t} and sec.class_id = p.class_id
        and sec.academic_year_id = p.academic_year_id and sec.archived_at is null
      join school_classes c on c.tenant_id = ${t} and c.id = sec.class_id
      where p.class_id is not null
      union all
      select p.paper_id, p.subject_id, p.held_on, p.exam_name, null::uuid, b.id, b.name, null::integer
      from papers p
      join coaching_batches b on b.tenant_id = ${t} and b.archived_at is null
        and (b.id = p.batch_id or (p.batch_id is null and b.course_id = p.course_id))
      where p.class_id is null
    )
    select g.exam_name, sub.name as subject_name, g.group_name, g.held_on::text as held_on, ms.status as sheet_status,
      (select st.full_name from teacher_assignments ta join staff st on st.tenant_id = ta.tenant_id and st.id = ta.staff_id
        where ta.tenant_id = ${t} and ta.kind = 'subject_teacher' and ta.subject_id = g.subject_id
          and (ta.section_id = g.section_id or ta.batch_id = g.batch_id)
          and ta.starts_on <= ${today}::date and (ta.ends_on is null or ta.ends_on >= ${today}::date)
        limit 1) as teacher_name
    from groups g
    join subjects sub on sub.tenant_id = ${t} and sub.id = g.subject_id
    left join mark_sheets ms on ms.tenant_id = ${t} and ms.examination_subject_id = g.paper_id
      and (ms.section_id = g.section_id or ms.batch_id = g.batch_id)
    where ms.id is null or ms.status = 'draft'
    order by g.held_on, g.exam_name, g.sort_order, g.group_name
    limit 200`);
  return result.rows.map((r) => ({
    examinationName: r.exam_name,
    subjectName: r.subject_name,
    groupName: r.group_name,
    heldOn: r.held_on,
    teacherName: r.teacher_name,
    state: r.sheet_status === null ? "none" : "draft",
  }));
}

export type StaffToday = {
  /** Null without `staff_attendance.mark`. */
  marks: {
    present: number;
    absent: number;
    halfDay: number;
    onLeave: number;
    unmarked: number;
  } | null;
  /** Null without `leave.decide`. */
  pendingLeave: number | null;
  /** Groups with periods today whose teacher is on approved leave and nobody covers (null without `leave.decide`). */
  uncovered: { leaveId: string; staffName: string; groups: number }[] | null;
};

export async function staffToday(
  db: Database,
  context: AccessContext,
  today: string,
): Promise<StaffToday | null> {
  const marker = can(context, "staff_attendance.mark");
  const decider = can(context, "leave.decide");
  if (!marker && !decider) return null;
  let marks: StaffToday["marks"] = null;
  if (marker) {
    const register = await staffAttendanceRegister(db, context, today);
    marks = { present: 0, absent: 0, halfDay: 0, onLeave: 0, unmarked: 0 };
    for (const r of register) {
      if (r.status === "present") marks.present++;
      else if (r.status === "absent") marks.absent++;
      else if (r.status === "half_day") marks.halfDay++;
      else if (r.status === "leave" || r.onLeave) marks.onLeave++;
      else marks.unmarked++;
    }
  }
  let pendingLeave: number | null = null;
  let uncovered: StaffToday["uncovered"] = null;
  if (decider) {
    const [requested, approved] = await Promise.all([
      listLeave(db, context, { status: "requested" }),
      listLeave(db, context, { status: "approved" }),
    ]);
    pendingLeave = requested.length;
    uncovered = [];
    for (const leave of approved.filter(
      (l) => l.startsOn <= today && l.endsOn >= today,
    )) {
      const cover = await leaveCover(db, context, leave.id);
      if (!cover) continue;
      const groups = cover.groups.filter(
        (g) =>
          (g.slots.some((s) => s.day === today) || g.register) &&
          !g.substitutes.some((s) => s.startsOn <= today && s.endsOn >= today),
      ).length;
      if (groups > 0)
        uncovered.push({
          leaveId: leave.id,
          staffName: leave.staffName,
          groups,
        });
    }
  }
  return { marks, pendingLeave, uncovered };
}

export type AdmissionsToday = {
  newToday: number;
  newThisWeek: number;
  followupsDue: number;
  followupsOverdue: number;
};

export async function admissionsToday(
  db: Database,
  context: AccessContext,
  today: string,
  filter: CcFilter,
): Promise<AdmissionsToday | null> {
  if (!can(context, "admissions.read")) return null;
  const t = context.tenantId;
  const scope =
    context.branchScope.kind === "all" && !filter.branchId
      ? sql`true`
      : branchScopeSql(context, filter, sql`e.branch_id`);
  const result = await db.execute<{ today: string; week: string }>(sql`
    select
      count(*) filter (where (e.created_at at time zone ts.tz)::date = ${today}::date)::text as today,
      count(*) filter (where (e.created_at at time zone ts.tz)::date > ${shiftDay(today, -7)}::date)::text as week
    from admission_enquiries e
    cross join (select coalesce((select timezone from tenant_settings where tenant_id = ${t}), 'UTC') as tz) ts
    where e.tenant_id = ${t} and e.status <> 'spam' and ${scope}`);
  const due = await listDueFollowups(db, context);
  return {
    newToday: Number(result.rows[0]?.today ?? 0),
    newThisWeek: Number(result.rows[0]?.week ?? 0),
    followupsDue: due.length,
    followupsOverdue: due.filter((d) => d.overdue).length,
  };
}

export type ComplaintsNow = { open: number; overdue: number; urgent: number };

export async function complaintsNow(
  db: Database,
  context: AccessContext,
): Promise<ComplaintsNow | null> {
  if (!can(context, "complaints.read")) return null;
  const all = await listFamilyRequests(db, context);
  const live = all.filter(
    (r) => r.status === "open" || r.status === "in_progress",
  );
  return {
    open: live.length,
    overdue: live.filter((r) => r.overdue).length,
    urgent: live.filter((r) => r.priority === "urgent").length,
  };
}

export type ResultsNow = {
  /** Mark sheets submitted by teachers, waiting for review and approval (`exams.read`). */
  awaitingReview: number | null;
  /** Approved mark sheets not yet published. */
  awaitingPublication: number | null;
  /** Messages that failed in the last 7 days (`messages.read`). */
  failedMessages: number | null;
};

export async function resultsNow(
  db: Database,
  context: AccessContext,
  today: string,
  filter: CcFilter,
): Promise<ResultsNow | null> {
  const exams = can(context, "exams.read");
  const msgs = can(context, "messages.read");
  if (!exams && !msgs) return null;
  const t = context.tenantId;
  const out: ResultsNow = {
    awaitingReview: null,
    awaitingPublication: null,
    failedMessages: null,
  };
  if (exams) {
    const r = await db.execute<{ submitted: string; approved: string }>(sql`
      select count(*) filter (where status = 'submitted')::text as submitted,
             count(*) filter (where status = 'in_review')::text as approved
      from mark_sheets ms
      where ms.tenant_id = ${t}
        and ${branchScopeSql(context, filter, sql`ms.branch_id`)}
        and ${programScopeSql(filter, sql`ms.branch_program_id`)}`);
    out.awaitingReview = Number(r.rows[0]?.submitted ?? 0);
    out.awaitingPublication = Number(r.rows[0]?.approved ?? 0);
  }
  if (msgs) {
    const r = await db.execute<{ n: string }>(sql`
      select count(*)::text as n from notification_deliveries
      where tenant_id = ${t} and status = 'failed' and created_at >= ${shiftDay(today, -7)}::date`);
    out.failedMessages = Number(r.rows[0]?.n ?? 0);
  }
  return out;
}

export type TimetableNow = { changedThisWeek: number };

/** Timetable periods published or retired in the last 7 days (`timetable.read`). */
export async function timetableNow(
  db: Database,
  context: AccessContext,
  today: string,
  filter: CcFilter,
): Promise<TimetableNow | null> {
  if (!can(context, "timetable.read")) return null;
  const since = shiftDay(today, -7);
  const r = await db.execute<{ n: string }>(sql`
    select count(*)::text as n from timetable_slots s
    where s.tenant_id = ${context.tenantId}
      and (s.published_at >= ${since}::date or s.retired_at >= ${since}::date)
      and ${branchScopeSql(context, filter, sql`s.branch_id`)}
      and ${programScopeSql(filter, sql`s.branch_program_id`)}`);
  return { changedThisWeek: Number(r.rows[0]?.n ?? 0) };
}

/** Throws unless the person may open the Command Centre. */
export function assertCommandCentre(context: AccessContext): void {
  assertCan(context, "reports.view");
}
