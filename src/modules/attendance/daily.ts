import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { canTeachGroup } from "@/modules/staff";
import { AttendanceGroupUnavailableError } from "./errors";
import { loadAttendanceGroup } from "./sessions";
import { isoDate, type AttendanceGroup } from "./validators";

/**
 * One day's attendance from SUBMITTED registers (Phase 48, for the assistant and anyone with the same access):
 *
 * - for the whole institute: `attendance.review`, counted in the person's branches only;
 * - for one class or batch: `attendance.review` in its branch, or a teacher (`attendance.manage`) who teaches it that
 *   day. Anyone else asking about a group is refused, never shown an empty answer.
 */
export type DayGroupAttendance = {
  sessionId: string;
  groupLabel: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
};
export type AbsentOnDay = {
  sessionId: string;
  enrollmentId: string;
  studentName: string;
  groupLabel: string;
};
export type DayAttendance = {
  day: string;
  groups: DayGroupAttendance[];
  totals: { present: number; absent: number; late: number; leave: number };
  absent: AbsentOnDay[];
};

const ABSENT_LIMIT = 200;

export async function attendanceOnDay(
  db: Database,
  context: AccessContext,
  input: { day: string; group?: AttendanceGroup },
): Promise<DayAttendance> {
  const day = isoDate.parse(input.day);
  let groupFilter = sql``;
  if (input.group) {
    const info = await loadAttendanceGroup(db, context.tenantId, input.group);
    if (!info) throw new AttendanceGroupUnavailableError();
    const reviews =
      can(context, "attendance.review") &&
      canAccessBranch(context, info.branchId);
    const teaches =
      !reviews &&
      can(context, "attendance.manage") &&
      (await canTeachGroup(db, context, input.group, day));
    if (!reviews && !teaches) throw new AccessDeniedError();
    groupFilter =
      "sectionId" in input.group
        ? sql`and s.section_id = ${input.group.sectionId}::uuid`
        : sql`and s.batch_id = ${input.group.batchId}::uuid`;
  } else {
    assertCan(context, "attendance.review");
  }
  const scope = context.branchScope;
  const branchFilter =
    input.group || scope.kind === "all"
      ? sql``
      : scope.branchIds.size === 0
        ? sql`and false`
        : sql`and s.branch_id in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  const label = sql`coalesce(c.name || ' ' || sec.name, co.name || ' – ' || b.name)`;
  const sessions = await db.execute<{
    id: string;
    label: string;
    present: string;
    absent: string;
    late: string;
    leave: string;
  }>(sql`
    select s.id, ${label} as label,
      count(r.id) filter (where r.status = 'present')::text as present,
      count(r.id) filter (where r.status = 'absent')::text as absent,
      count(r.id) filter (where r.status = 'late')::text as late,
      count(r.id) filter (where r.status = 'leave')::text as leave
    from attendance_sessions s
    left join school_sections sec on sec.tenant_id = s.tenant_id and sec.id = s.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = s.tenant_id and b.id = s.batch_id
    left join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    left join attendance_records r on r.tenant_id = s.tenant_id and r.session_id = s.id
    where s.tenant_id = ${context.tenantId} and s.status = 'submitted' and s.session_date = ${day}::date
      ${groupFilter} ${branchFilter}
    group by s.id, ${label}, c.sort_order
    order by c.sort_order, ${label}, s.id`);
  const absent = await db.execute<{
    session_id: string;
    enrollment_id: string;
    student_name: string;
    label: string;
  }>(sql`
    select s.id as session_id, r.enrollment_id, st.full_name as student_name, ${label} as label
    from attendance_sessions s
    join attendance_records r on r.tenant_id = s.tenant_id and r.session_id = s.id and r.status = 'absent'
    join student_enrollments e on e.tenant_id = r.tenant_id and e.id = r.enrollment_id
    join students st on st.tenant_id = e.tenant_id and st.id = e.student_id
    left join school_sections sec on sec.tenant_id = s.tenant_id and sec.id = s.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = s.tenant_id and b.id = s.batch_id
    left join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where s.tenant_id = ${context.tenantId} and s.status = 'submitted' and s.session_date = ${day}::date
      ${groupFilter} ${branchFilter}
    order by ${label}, st.full_name
    limit ${ABSENT_LIMIT}`);
  const groups = sessions.rows.map((r) => ({
    sessionId: r.id,
    groupLabel: r.label,
    present: Number(r.present),
    absent: Number(r.absent),
    late: Number(r.late),
    leave: Number(r.leave),
  }));
  const sum = (k: "present" | "absent" | "late" | "leave") =>
    groups.reduce((n, g) => n + g[k], 0);
  return {
    day,
    groups,
    totals: {
      present: sum("present"),
      absent: sum("absent"),
      late: sum("late"),
      leave: sum("leave"),
    },
    absent: absent.rows.map((r) => ({
      sessionId: r.session_id,
      enrollmentId: r.enrollment_id,
      studentName: r.student_name,
      groupLabel: r.label,
    })),
  };
}
