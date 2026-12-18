import { sql } from "drizzle-orm";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import { listTeacherAssignments } from "@/modules/staff/assignments";
import {
  leaveBalances,
  leaveCover,
  listLeave,
  staffAttendanceRegister,
} from "@/modules/staff/leave";
import { getStaff } from "@/modules/staff/staff";
import { listApprovals, listTasks } from "@/modules/tasks-approvals";
import { getGroupProgress } from "@/modules/timetable/syllabus";
import {
  getGroupTimetable,
  timetableGroupKey,
} from "@/modules/timetable/timetable";
import {
  part,
  Refusal,
  table,
  type AssistantPart,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { branchIn, resolveGroup, resolveStaff } from "../resolve";
import { fill } from "../text";
import { dayOf, links, screenLink } from "./common";

const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

export async function staffToday(
  env: ToolEnv,
  call: CallOf<"staffToday">,
): Promise<AssistantPart> {
  const { t } = env;
  const day = dayOf(env, call.args.day);
  const marker = can(env.context, "staff_attendance.mark");
  const decider = can(env.context, "leave.decide");
  if (!marker && !decider) throw new AccessDeniedError();
  const register = marker
    ? await staffAttendanceRegister(env.db, env.context, day)
    : [];
  const count = (s: string) => register.filter((r) => r.status === s).length;
  const onLeave = register.filter(
    (r) => r.onLeave || r.status === "leave",
  ).length;
  const unmarked = register.filter((r) => !r.status && !r.onLeave).length;
  const leave = decider
    ? (await listLeave(env.db, env.context, { status: "approved" })).filter(
        (l) => l.startsOn <= day && l.endsOn >= day,
      )
    : [];
  const rows: Cell[][] = marker
    ? register
        .filter((r) => r.status !== "present")
        .map((r) => [
          r.name,
          r.onLeave
            ? t.staffStatus.leave
            : r.status
              ? (t.staffStatus[r.status] ?? r.status)
              : t.staffStatus.unmarked,
        ])
    : leave.map((l) => [l.staffName, `${t.staffStatus.leave} · ${l.typeName}`]);
  return part(call.tool, {
    title: fill(t.staffTodayTitle, { day }),
    lines: [
      marker
        ? fill(t.staffTodayLine, {
            present: count("present"),
            absent: count("absent"),
            half: count("half_day"),
            leave: onLeave,
            unmarked,
          })
        : fill(t.staffLeaveLine, { count: leave.length }),
    ],
    table: table([t.col.staff, t.col.status], rows, rows.length),
    source: marker
      ? screenLink(env, "staff-attendance", {}, { day })
      : screenLink(env, "leave"),
    facts: marker
      ? {
          staffPresent: count("present"),
          staffAbsent: count("absent"),
          staffOnLeave: onLeave,
        }
      : { staffOnLeave: leave.length },
  });
}

export async function staffContact(
  env: ToolEnv,
  call: CallOf<"staffContact">,
): Promise<AssistantPart> {
  const { t } = env;
  const ref = await resolveStaff(env, call.args.staff);
  const staff = await getStaff(env.db, env.context, ref.id);
  const email = staff.account?.email ?? null;
  const shown: Cell = !email
    ? t.noAccount
    : can(env.context, "assistant.contacts")
      ? { text: email, href: `mailto:${email}` }
      : t.phoneHidden;
  return part(call.tool, {
    title: staff.fullName,
    lines: [t.staffNoPhone],
    table: table(
      [t.col.what, t.col.value],
      [
        [t.col.branch, staff.homeBranchName],
        [t.col.subject, staff.subjectExpertise ?? "—"],
        [t.col.email, shown],
      ],
    ),
    source: screenLink(env, "staff-member", { staffId: staff.id }),
  });
}

export async function leaveBalance(
  env: ToolEnv,
  call: CallOf<"leaveBalance">,
): Promise<AssistantPart> {
  const { t } = env;
  const ref = call.args.staff ? await resolveStaff(env, call.args.staff) : null;
  const balances = await leaveBalances(env.db, env.context, ref?.id);
  return part(call.tool, {
    title: ref
      ? fill(t.leaveBalanceOf, { name: ref.label })
      : t.leaveBalanceMine,
    lines: balances.length ? [] : [t.leaveBalanceNone],
    table: table(
      [t.col.type, t.col.allowance, t.col.used, t.col.left],
      balances.map((b) => [
        b.name,
        days(b.allowanceHalves),
        days(b.usedHalves),
        days(b.allowanceHalves - b.usedHalves),
      ]),
    ),
    source: screenLink(env, "leave"),
  });
}
const days = (halves: number) => String(halves / 2);

export async function coverToday(
  env: ToolEnv,
  call: CallOf<"coverToday">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "leave.decide")) throw new AccessDeniedError();
  const day = dayOf(env, call.args.day);
  const leave = (
    await listLeave(env.db, env.context, { status: "approved" })
  ).filter((l) => l.startsOn <= day && l.endsOn >= day);
  const rows: Cell[][] = [];
  let uncovered = 0;
  for (const l of leave) {
    const cover = await leaveCover(env.db, env.context, l.id);
    for (const g of cover?.groups ?? []) {
      if (!g.slots.some((s) => s.day === day) && !g.register) continue;
      const sub = g.substitutes.find(
        (s) => s.startsOn <= day && s.endsOn >= day,
      );
      if (!sub) uncovered++;
      rows.push([
        { text: l.staffName, href: `/admin/leave/${l.id}` },
        [g.groupName, g.subjectName].filter(Boolean).join(" · "),
        sub ? sub.staffName : t.noSubstitute,
      ]);
    }
  }
  return part(call.tool, {
    title: fill(t.coverTitle, { day }),
    lines: [
      leave.length
        ? fill(t.coverLine, { leave: leave.length, uncovered })
        : t.coverNone,
    ],
    table: table(
      [t.col.onLeave, t.col.group, t.col.substitute],
      rows,
      rows.length,
    ),
    source: screenLink(env, "leave"),
    facts: { staffOnLeave: leave.length, uncoveredClasses: uncovered },
  });
}

export async function teacherOf(
  env: ToolEnv,
  call: CallOf<"teacherOf">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!call.args.group) return allTeachers(env, call);
  const group = await resolveGroup(env, call.args.group);
  const list = await listTeacherAssignments(
    env.db,
    env.context,
    "batchId" in group
      ? { batchId: group.batchId }
      : { sectionId: group.sectionId },
    { on: env.today },
  );
  const subject = call.args.subject?.toLowerCase();
  const rows = list.filter(
    (a) => !subject || (a.subjectName ?? "").toLowerCase().includes(subject),
  );
  if (rows.length === 1)
    env.slots.staff = { id: rows[0]!.staffId, label: rows[0]!.staffName };
  return part(call.tool, {
    title: fill(t.teachersOfTitle, { group: group.label }),
    lines: rows.length ? [] : [t.teachersNone],
    table: table(
      [t.col.teacher, t.col.subject, t.col.role],
      rows.map((a) => [
        { text: a.staffName, href: `/admin/staff/${a.staffId}` },
        a.subjectName ?? "—",
        t.teacherKinds[a.kind] ?? a.kind,
      ]),
    ),
    source:
      "batchId" in group
        ? screenLink(env, "batch", { batchId: group.batchId })
        : screenLink(env, "section", { sectionId: group.sectionId }),
  });
}

/** "Sab teachers ke naam": every active staff member in the person's branches, optionally one subject's. */
async function allTeachers(
  env: ToolEnv,
  call: CallOf<"teacherOf">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "staff.read")) throw new AccessDeniedError();
  const subject = call.args.subject?.trim();
  const pattern = subject
    ? `%${subject.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    : null;
  const rows = await env.db.execute<{
    id: string;
    full_name: string;
    subject_expertise: string | null;
    branch: string | null;
  }>(sql`
    select st.id, st.full_name, st.subject_expertise, b.name as branch
    from staff st
    left join branches b on b.tenant_id = st.tenant_id and b.id = st.home_branch_id
    where st.tenant_id = ${env.context.tenantId} and st.archived_at is null
      and st.employment_status = 'active'
      and ${branchIn(env.context, sql`st.home_branch_id`)}
      ${pattern ? sql`and st.subject_expertise ilike ${pattern}` : sql``}
    order by st.full_name
    limit 200`);
  const list = rows.rows;
  if (list.length === 1)
    env.slots.staff = { id: list[0]!.id, label: list[0]!.full_name };
  return part(call.tool, {
    title: fill(t.teachersAllTitle, { count: list.length }),
    lines: list.length ? [] : [t.teachersAllNone],
    table: table(
      [t.col.teacher, t.col.subject, t.col.branch],
      list.map((r) => [
        { text: r.full_name, href: `/admin/staff/${r.id}` },
        r.subject_expertise ?? "—",
        r.branch ?? "—",
      ]),
    ),
    source: screenLink(env, "staff-list"),
    facts: { teachers: list.length },
  });
}

export async function timetableToday(
  env: ToolEnv,
  call: CallOf<"timetableToday">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "timetable.read")) throw new AccessDeniedError();
  const day =
    call.args.day === "yesterday" || call.args.day === "today" || !call.args.day
      ? dayOf(env, call.args.day)
      : call.args.day;
  const weekday = isoWeekday(day);
  if (call.args.group) {
    const group = await resolveGroup(env, call.args.group);
    const tt = await getGroupTimetable(
      env.db,
      env.context,
      "batchId" in group
        ? { batchId: group.batchId }
        : { sectionId: group.sectionId },
    );
    if (!tt) throw new AccessDeniedError();
    const slots = tt.slots.filter(
      (s) => s.status === "published" && s.weekday === weekday,
    );
    return part(call.tool, {
      title: fill(t.timetableTitle, { who: group.label, day }),
      lines: slots.length ? [] : [t.timetableNone],
      table: table(
        [t.col.time, t.col.subject, t.col.teacher, t.col.room],
        slots.map((s) => [
          `${s.startsAt}–${s.endsAt}`,
          s.subjectName ?? "—",
          s.staffName ?? "—",
          s.classroomName ?? "—",
        ]),
      ),
      source: screenLink(env, "group-timetable", {
        groupKey: timetableGroupKey(
          "batchId" in group
            ? { batchId: group.batchId }
            : { sectionId: group.sectionId },
        ),
      }),
      facts: { periods: slots.length },
    });
  }
  const staff = call.args.staff
    ? await resolveStaff(env, call.args.staff)
    : null;
  const rows = await env.db.execute<{
    starts: string;
    ends: string;
    subject: string | null;
    teacher: string | null;
    grp: string;
    room: string | null;
  }>(sql`
    select to_char(sl.starts_at, 'HH24:MI') as starts, to_char(sl.ends_at, 'HH24:MI') as ends,
      sub.name as subject, st.full_name as teacher, cr.name as room,
      coalesce(c.name || ' ' || sec.name, co.name || ' – ' || b.name) as grp
    from timetable_slots sl
    left join subjects sub on sub.tenant_id = sl.tenant_id and sub.id = sl.subject_id
    left join staff st on st.tenant_id = sl.tenant_id and st.id = sl.staff_id
    left join classrooms cr on cr.tenant_id = sl.tenant_id and cr.id = sl.classroom_id
    left join school_sections sec on sec.tenant_id = sl.tenant_id and sec.id = sl.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = sl.tenant_id and b.id = sl.batch_id
    left join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where sl.tenant_id = ${env.context.tenantId} and sl.status = 'published' and sl.weekday = ${weekday}
      and ${branchIn(env.context, sql`sl.branch_id`)}
      ${
        staff
          ? sql`and sl.staff_id = ${staff.id}::uuid`
          : can(env.context, "timetable.manage") ||
              can(env.context, "attendance.review")
            ? sql``
            : sql`and sl.staff_id in (select id from staff where tenant_id = ${env.context.tenantId} and membership_id in (
                select id from tenant_memberships where tenant_id = ${env.context.tenantId} and user_id = ${env.context.userId}))`
      }
    order by sl.starts_at, grp`);
  return part(call.tool, {
    title: fill(t.timetableTitle, { who: staff?.label ?? t.everyone, day }),
    lines: rows.rows.length
      ? [fill(t.timetableLine, { count: rows.rows.length })]
      : [t.timetableNone],
    table: table(
      [t.col.time, t.col.group, t.col.subject, t.col.teacher],
      rows.rows.map((r) => [
        `${r.starts}–${r.ends}`,
        r.grp,
        r.subject ?? "—",
        r.teacher ?? "—",
      ]),
      rows.rows.length,
    ),
    source: screenLink(env, "timetable"),
    facts: { periods: rows.rows.length },
  });
}

export async function syllabusProgress(
  env: ToolEnv,
  call: CallOf<"syllabusProgress">,
): Promise<AssistantPart> {
  const { t } = env;
  const group = await resolveGroup(env, call.args.group);
  const tg =
    "batchId" in group
      ? { batchId: group.batchId }
      : { sectionId: group.sectionId };
  const progress = await getGroupProgress(env.db, env.context, tg);
  if (!progress) throw new AccessDeniedError();
  const subject = call.args.subject?.toLowerCase();
  const subjects = progress.subjects.filter(
    (s) => !subject || s.subjectName.toLowerCase().includes(subject),
  );
  if (subject && !subjects.length)
    throw new Refusal(fill(t.subjectNotFound, { name: call.args.subject! }));
  return part(call.tool, {
    title: fill(t.syllabusTitle, { group: group.label }),
    lines: subjects.length ? [] : [t.syllabusNone],
    table: table(
      [t.col.subject, t.col.done, t.col.percent],
      subjects.map((s) => [
        s.subjectName,
        `${s.completed}/${s.total}`,
        s.total ? `${Math.round((s.completed * 100) / s.total)}%` : "—",
      ]),
    ),
    source: screenLink(env, "syllabus-progress", {
      groupKey: timetableGroupKey(tg),
    }),
  });
}

// ------------------------------------------------------------------ work (Phase 48)

export async function pendingApprovals(
  env: ToolEnv,
  call: CallOf<"pendingApprovals">,
): Promise<AssistantPart> {
  const { t, db, context } = env;
  const requests = can(context, "approvals.decide")
    ? (await listApprovals(db, context, { status: "pending" })).filter(
        (r) => r.requestedByUserId !== context.userId,
      )
    : null;
  const leave = can(context, "leave.decide")
    ? await listLeave(db, context, { status: "requested" })
    : null;
  if (requests === null && leave === null) throw new AccessDeniedError();
  const r = requests ?? [];
  const l = leave ?? [];
  return part(call.tool, {
    title: t.approvalsTitle,
    lines: [
      r.length + l.length === 0
        ? t.approvalsNone
        : fill(t.approvalsLine, { requests: r.length, leave: l.length }),
    ],
    table: table(
      [t.col.what, t.col.requestedBy],
      [
        ...r.map((x) => [x.resourceName ?? x.resourceType, x.requestedByName]),
        ...l.map((x) => [
          {
            text: fill(t.leaveRow, { from: x.startsOn, to: x.endsOn }),
            href: `/admin/leave/${x.id}`,
          },
          x.staffName,
        ]),
      ],
      r.length + l.length,
    ),
    source:
      r.length || !leave
        ? screenLink(env, "approvals")
        : screenLink(env, "leave"),
    more: links(r.length && leave ? screenLink(env, "leave") : null),
    facts: { approvalsWaiting: r.length, leaveWaiting: l.length },
  });
}

export async function overdueTasks(
  env: ToolEnv,
  call: CallOf<"overdueTasks">,
): Promise<AssistantPart> {
  const { t } = env;
  const tasks = await listTasks(
    env.db,
    env.context,
    can(env.context, "tasks.manage") ? "all" : "mine",
  );
  const overdue = tasks.filter(
    (x) =>
      (x.status === "open" || x.status === "in_progress") &&
      x.dueOn !== null &&
      x.dueOn < env.today,
  );
  return part(call.tool, {
    title: t.tasksTitle,
    lines: [
      overdue.length === 0
        ? t.tasksNone
        : fill(t.tasksLine, { count: overdue.length }),
    ],
    table: table(
      [t.col.task, t.col.assignee, t.col.due],
      overdue.map((x) => [
        { text: x.title, href: `/admin/tasks/${x.id}` },
        x.assigneeName,
        x.dueOn!,
      ]),
      overdue.length,
    ),
    source: screenLink(env, "tasks"),
    facts: { overdueTasks: overdue.length },
  });
}
