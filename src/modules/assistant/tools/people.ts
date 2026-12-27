import { compareClassNames } from "@/lib/text";
import { sql } from "drizzle-orm";
import {
  getBatchSeats,
  listBatchRoster,
  listBatches,
} from "@/modules/academics-coaching";
import { listSectionRoster } from "@/modules/academics-school";
import { listEnquiries } from "@/modules/admissions/staff";
import { listApplications } from "@/modules/admissions/applications";
import { getStudentTrend } from "@/modules/examinations/analysis";
import { listDueFollowups } from "@/modules/family-desk/followups";
import { listFeeInvoicesForStudent } from "@/modules/finance/invoices";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  admissionsFunnel as funnelReport,
  studentStrength,
} from "@/modules/reporting";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";
import { listLinksForStudent } from "@/modules/students/links";
import {
  part,
  table,
  type AssistantPart,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import {
  resolveGroup,
  resolveGuardian,
  resolveStudent,
  visibleStudent,
} from "../resolve";
import { fill } from "../text";
import { studentAttendanceStats } from "./attendance";
import {
  dateOf,
  links,
  money,
  pct,
  phoneCell,
  rangeOf,
  screenLink,
} from "./common";

export async function studentProfile(
  env: ToolEnv,
  call: CallOf<"studentProfile">,
): Promise<AssistantPart> {
  const { t, db, context } = env;
  const student = await resolveStudent(env, call.args.student);
  const enrollments = await listEnrollmentsForStudent(db, context, student.id);
  const groups = await currentGroups(env, student.id);
  const lines: string[] = [];
  const facts: Record<string, number> = {};
  const rows: Cell[][] = [];
  for (const e of enrollments.filter((x) => x.status === "active"))
    rows.push([t.col.enrollment, `${e.programName} · ${e.branchName}`]);
  if (groups) rows.push([t.col.group, groups]);
  if (can(context, "guardians.read")) {
    const guardians = (
      await listLinksForStudent(db, context, student.id)
    ).filter((l) => l.accessStatus === "active");
    for (const g of guardians)
      rows.push([
        `${t.col.guardian} (${t.relations[g.relationshipType] ?? g.relationshipType})`,
        g.guardianName,
      ]);
  }
  if (can(context, "fees.read")) {
    const invoices = await listFeeInvoicesForStudent(db, context, student.id);
    const live = invoices.filter((i) => i.status !== "cancelled");
    const due = live.reduce((n, i) => n + i.outstandingPaise, 0);
    const overdue = live
      .filter((i) => i.overdue)
      .reduce((n, i) => n + i.outstandingPaise, 0);
    rows.push([
      t.col.feeBalance,
      `${money(due)}${overdue ? ` (${fill(t.overdueAmount, { amount: money(overdue) })})` : ""}`,
    ]);
    facts.feesDuePaise = due;
  }
  if (can(context, "attendance.review")) {
    const range = rangeOf(env, undefined, "this_month");
    const a = await studentAttendanceStats(env, student.id, range);
    rows.push([
      t.col.attendanceMonth,
      a.marks ? `${pct(a.percent)} (${a.present}/${a.marks})` : "—",
    ]);
    if (a.percent !== null) facts.attendancePercent = a.percent;
  }
  if (can(context, "exams.read")) {
    let last: { name: string; percent: string | null } | null = null;
    for (const e of enrollments) {
      const trend = await getStudentTrend(db, context, e.id).catch(() => null);
      const p = trend?.points.at(-1);
      if (p) last = { name: p.examName, percent: p.percent };
    }
    if (last)
      rows.push([t.col.lastResult, `${last.name}: ${pct(last.percent)}`]);
  }
  if (can(context, "complaints.read")) {
    const open = await env.db.execute<{ n: string }>(sql`
      select count(*)::text as n from family_requests r
      where r.tenant_id = ${context.tenantId} and r.student_id = ${student.id}::uuid
        and r.status in ('open', 'in_progress')`);
    const n = Number(open.rows[0]?.n ?? 0);
    rows.push([t.col.openRequests, String(n)]);
    facts.openRequests = n;
  }
  return part(call.tool, {
    title: student.label,
    lines,
    table: table([t.col.what, t.col.value], rows),
    source: screenLink(env, "student", { studentId: student.id }),
    facts,
  });
}

/** The student's current class and section and batches, as one line. */
async function currentGroups(env: ToolEnv, studentId: string) {
  const rows = await env.db.execute<{ label: string }>(sql`
    select c.name || ' ' || sec.name as label from student_enrollments e
    join enrollment_placements p on p.tenant_id = e.tenant_id and p.enrollment_id = e.id and p.ended_at is null
    join school_sections sec on sec.tenant_id = p.tenant_id and sec.id = p.section_id
    join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    where e.tenant_id = ${env.context.tenantId} and e.student_id = ${studentId}::uuid and e.status = 'active'
    union all
    select co.name || ' – ' || b.name from student_enrollments e
    join enrollment_batch_assignments a on a.tenant_id = e.tenant_id and a.enrollment_id = e.id and a.ended_at is null
    join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
    join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where e.tenant_id = ${env.context.tenantId} and e.student_id = ${studentId}::uuid and e.status = 'active'`);
  return rows.rows.map((r) => r.label).join(", ") || null;
}

export async function guardianContact(
  env: ToolEnv,
  call: CallOf<"guardianContact">,
): Promise<AssistantPart> {
  const { t, db, context } = env;
  if (!can(context, "guardians.read")) throw new AccessDeniedError();
  const { student: s, guardian: g } = call.args;
  if (g && !s) {
    const guardian = await resolveGuardian(env, g);
    const rows = await db.execute<{ full_name: string; phone: string }>(sql`
      select full_name, phone from guardians where tenant_id = ${context.tenantId} and id = ${guardian.id}::uuid`);
    const row = rows.rows[0]!;
    return part(call.tool, {
      title: guardian.label,
      table: table(
        [t.col.guardian, t.col.phone],
        [[row.full_name, phoneCell(env, row.phone)]],
      ),
      source: screenLink(env, "guardian", { guardianId: guardian.id }),
    });
  }
  const student = await resolveStudent(env, s ?? "previous");
  const guardians = (await listLinksForStudent(db, context, student.id)).filter(
    (l) => l.accessStatus === "active",
  );
  if (guardians.length === 1) {
    const only = guardians[0]!;
    env.slots.guardian = { id: only.guardianId, label: only.guardianName };
  }
  return part(call.tool, {
    title: fill(t.guardiansOf, { name: student.label }),
    lines: guardians.length ? [] : [t.noGuardians],
    table: table(
      [t.col.guardian, t.col.relation, t.col.phone, t.col.verified],
      guardians.map((l) => [
        l.guardianName,
        t.relations[l.relationshipType] ?? l.relationshipType,
        phoneCell(env, l.guardianPhone),
        l.verificationStatus === "verified" ? t.yes : t.no,
      ]),
    ),
    source: screenLink(env, "student", { studentId: student.id }),
  });
}

export async function strength(
  env: ToolEnv,
  call: CallOf<"studentStrength">,
): Promise<AssistantPart> {
  const { t } = env;
  const by = call.args.by ?? "branch";
  if (by === "group") {
    if (
      !can(env.context, "students.read") ||
      !can(env.context, "academics.read")
    )
      throw new AccessDeniedError();
    const rows = await env.db.execute<{ label: string; n: string }>(sql`
      select x.label, count(distinct x.student_id)::text as n from (
        select c.name || ' ' || sec.name as label, e.student_id from enrollment_placements p
        join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id and e.status = 'active'
        join school_sections sec on sec.tenant_id = p.tenant_id and sec.id = p.section_id
        join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
        where p.tenant_id = ${env.context.tenantId} and p.ended_at is null and ${visibleBranch(env, sql`p.branch_id`)}
        union all
        select co.name || ' – ' || b.name, e.student_id from enrollment_batch_assignments a
        join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id and e.status = 'active'
        join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
        join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
        where a.tenant_id = ${env.context.tenantId} and a.ended_at is null and ${visibleBranch(env, sql`a.branch_id`)}
      ) x group by x.label`);
    rows.rows.sort((a, b) => compareClassNames(a.label, b.label));
    const total = rows.rows.reduce((n, r) => n + Number(r.n), 0);
    return part(call.tool, {
      title: t.strengthTitle,
      lines: [fill(t.strengthGroups, { count: rows.rows.length })],
      table: table(
        [t.col.group, t.col.students],
        rows.rows.map((r) => [r.label, r.n]),
        rows.rows.length,
      ),
      source: screenLink(env, "academics"),
      facts: { groupPlaces: total },
    });
  }
  const rows = await studentStrength(env.db, env.context, {
    branchId: null,
    programId: null,
  });
  if (!rows) throw new AccessDeniedError();
  const grouped = new Map<string, number>();
  for (const r of rows) {
    const key = by === "program" ? r.programName : r.branchName;
    grouped.set(key, (grouped.get(key) ?? 0) + r.active);
  }
  const total = [...grouped.values()].reduce((a, b) => a + b, 0);
  return part(call.tool, {
    title: t.strengthTitle,
    lines: [fill(t.strengthLine, { count: total })],
    table: table(
      [by === "program" ? t.col.program : t.col.branch, t.col.students],
      [...grouped].map(([k, v]) => [k, String(v)]),
    ),
    source: screenLink(env, "command-centre"),
    facts: { activeEnrollments: total },
  });
}

const visibleBranch = (env: ToolEnv, column: ReturnType<typeof sql>) => {
  const scope = env.context.branchScope;
  if (scope.kind === "all") return sql`true`;
  if (scope.branchIds.size === 0) return sql`false`;
  return sql`${column} in (${sql.join(
    [...scope.branchIds].map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
};

export async function newAdmissions(
  env: ToolEnv,
  call: CallOf<"newAdmissions">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "students.read")) throw new AccessDeniedError();
  const range = rangeOf(env, call.args.period, "this_month");
  const tz = sql`(select coalesce((select timezone from tenant_settings where tenant_id = ${env.context.tenantId}), 'UTC'))`;
  const rows = await env.db.execute<{
    id: string;
    name: string;
    program: string;
    branch: string;
    on: string;
  }>(sql`
    select s.id, s.full_name as name, pr.name as program, br.name as branch,
      to_char((e.activated_at at time zone ${tz})::date, 'YYYY-MM-DD') as on
    from student_enrollments e
    join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
    join branch_programs bp on bp.tenant_id = e.tenant_id and bp.id = e.branch_program_id
    join programs pr on pr.tenant_id = bp.tenant_id and pr.id = bp.program_id
    join branches br on br.tenant_id = e.tenant_id and br.id = e.branch_id
    where e.tenant_id = ${env.context.tenantId} and ${visibleBranch(env, sql`e.branch_id`)}
      and (e.activated_at at time zone ${tz})::date between ${range.from}::date and ${range.to}::date
    order by e.activated_at desc`);
  return part(call.tool, {
    title: fill(t.newAdmissionsTitle, { period: range.label }),
    lines: [fill(t.newAdmissionsLine, { count: rows.rows.length })],
    table: table(
      [t.col.student, t.col.program, t.col.branch, t.col.date],
      rows.rows.map((r) => [
        { text: r.name, href: `/admin/students/${r.id}` },
        r.program,
        r.branch,
        r.on,
      ]),
      rows.rows.length,
    ),
    source: screenLink(env, "students"),
    facts: { newAdmissions: rows.rows.length },
  });
}

export async function batchRoster(
  env: ToolEnv,
  call: CallOf<"batchRoster">,
): Promise<AssistantPart> {
  const { t } = env;
  const group = await resolveGroup(env, call.args.group);
  const roster =
    "batchId" in group
      ? (await listBatchRoster(env.db, env.context, group.batchId)).map(
          (r) => ({
            id: r.studentId,
            name: r.studentName,
            no: r.admissionNumber,
          }),
        )
      : (await listSectionRoster(env.db, env.context, group.sectionId)).map(
          (r) => ({
            id: r.studentId,
            name: r.fullName,
            no: r.admissionNumber,
          }),
        );
  return part(call.tool, {
    title: fill(t.rosterTitle, { group: group.label }),
    lines: [fill(t.rosterLine, { count: roster.length })],
    table: table(
      [t.col.student, t.col.admissionNumber],
      roster.map((r) => [
        { text: r.name, href: `/admin/students/${r.id}` },
        r.no ?? "—",
      ]),
      roster.length,
    ),
    source:
      "batchId" in group
        ? screenLink(env, "batch", { batchId: group.batchId })
        : screenLink(env, "section", { sectionId: group.sectionId }),
    facts: { students: roster.length },
  });
}

export async function batchSeats(
  env: ToolEnv,
  call: CallOf<"batchSeats">,
): Promise<AssistantPart> {
  const { t } = env;
  if (call.args.group) {
    const group = await resolveGroup(env, call.args.group);
    if (!("batchId" in group)) throw new AccessDeniedError();
    const s = await getBatchSeats(env.db, env.context, group.batchId);
    return part(call.tool, {
      title: fill(t.seatsTitle, { group: group.label }),
      lines: [
        s.capacity === null
          ? fill(t.seatsNoLimit, { used: s.used })
          : fill(t.seatsLine, {
              used: s.used,
              capacity: s.capacity,
              free: s.free ?? 0,
            }),
      ],
      source: screenLink(env, "batch", { batchId: group.batchId }),
      facts: { seatsUsed: s.used, seatsFree: s.free ?? 0 },
    });
  }
  const batches = (await listBatches(env.db, env.context)).filter(
    (b) => !b.archivedAt,
  );
  const rows: Cell[][] = [];
  let free = 0;
  for (const b of batches) {
    const s = await getBatchSeats(env.db, env.context, b.id);
    free += s.free ?? 0;
    rows.push([
      {
        text: `${b.courseName} – ${b.name}`,
        href: `/admin/academics/coaching/batches/${b.id}`,
      },
      String(s.used),
      s.capacity === null ? "—" : String(s.capacity),
      s.free === null ? "—" : String(s.free),
    ]);
  }
  return part(call.tool, {
    title: t.seatsAllTitle,
    lines: [fill(t.seatsAllLine, { batches: batches.length, free })],
    table: table(
      [t.col.batch, t.col.used, t.col.capacity, t.col.free],
      rows,
      rows.length,
    ),
    source: screenLink(env, "coaching"),
    facts: { batches: batches.length, seatsFree: free },
  });
}

// ------------------------------------------------------------------ admissions

export async function enquiryList(
  env: ToolEnv,
  call: CallOf<"enquiryList">,
): Promise<AssistantPart> {
  const { t } = env;
  const wanted = call.args.status;
  const range = call.args.period ? rangeOf(env, call.args.period) : null;
  const items = [];
  for (let page = 1; page <= 10; page++) {
    const list = await listEnquiries(env.db, env.context, {
      status: wanted && wanted !== "open" ? wanted : undefined,
      page,
    });
    items.push(...list.items);
    if (!list.hasNext) break;
    if (
      range &&
      list.items.at(-1)!.createdAt.toISOString().slice(0, 10) < range.from
    )
      break;
  }
  const filtered = items.filter(
    (e) =>
      (wanted !== "open" || e.status === "new" || e.status === "contacted") &&
      e.status !== "spam" &&
      (!range ||
        (dateOf(e.createdAt) >= range.from && dateOf(e.createdAt) <= range.to)),
  );
  return part(call.tool, {
    title: t.enquiriesTitle + (range ? ` · ${range.label}` : ""),
    lines: [fill(t.enquiriesLine, { count: filtered.length })],
    table: table(
      [t.col.child, t.col.guardian, t.col.status, t.col.branch, t.col.date],
      filtered.map((e) => [
        { text: e.childName, href: `/admin/admissions/${e.id}` },
        e.guardianName,
        t.enquiryStatus[e.status] ?? e.status,
        e.branchName ?? "—",
        dateOf(e.createdAt),
      ]),
      filtered.length,
    ),
    source: screenLink(
      env,
      "enquiries",
      {},
      wanted && wanted !== "open" ? { status: wanted } : {},
    ),
    facts: { enquiries: filtered.length },
  });
}

export async function dueFollowups(
  env: ToolEnv,
  call: CallOf<"dueFollowups">,
): Promise<AssistantPart> {
  const { t } = env;
  const due = await listDueFollowups(env.db, env.context, {
    overdueOnly: call.args.overdueOnly,
  });
  const overdue = due.filter((d) => d.overdue).length;
  return part(call.tool, {
    title: t.followupsTitle,
    lines: [fill(t.followupsLine, { count: due.length, overdue })],
    table: table(
      [t.col.child, t.col.guardian, t.col.due, t.col.owner],
      due.map((d) => [
        { text: d.childName, href: `/admin/admissions/${d.enquiryId}` },
        d.guardianName,
        d.overdue ? `${d.dueOn} · ${t.overdue}` : d.dueOn,
        d.assignedName ?? "—",
      ]),
      due.length,
    ),
    source: screenLink(env, "enquiries"),
    facts: { followupsDue: due.length, followupsOverdue: overdue },
  });
}

export async function applicationsPending(
  env: ToolEnv,
  call: CallOf<"applicationsPending">,
): Promise<AssistantPart> {
  const { t } = env;
  const items = [];
  for (const status of ["pending_approval", "in_progress", "approved"]) {
    for (let page = 1; page <= 5; page++) {
      const list = await listApplications(env.db, env.context, {
        status,
        page,
      });
      items.push(...list.items);
      if (!list.hasNext) break;
    }
  }
  return part(call.tool, {
    title: t.applicationsTitle,
    lines: [fill(t.applicationsLine, { count: items.length })],
    table: table(
      [t.col.applicant, t.col.status, t.col.branch, t.col.date],
      items.map((a) => [
        {
          text: a.applicantName,
          href: `/admin/admissions/applications/${a.id}`,
        },
        t.applicationStatus[a.status] ?? a.status,
        a.branchName ?? "—",
        dateOf(a.createdAt),
      ]),
      items.length,
    ),
    source: screenLink(env, "applications"),
    facts: { applicationsPending: items.length },
  });
}

export async function admissionsFunnel(
  env: ToolEnv,
  call: CallOf<"admissionsFunnel">,
): Promise<AssistantPart> {
  const { t } = env;
  const range = rangeOf(env, call.args.period, "this_month");
  const f = await funnelReport(env.db, env.context, range, {
    branchId: null,
    programId: null,
  });
  if (!f) throw new AccessDeniedError();
  return part(call.tool, {
    title: fill(t.funnelTitle, { period: range.label }),
    lines: [fill(t.funnelLine, { ...f })],
    table: table(
      [t.col.stage, t.col.count],
      [
        [t.funnel.enquiries, String(f.enquiries)],
        [t.funnel.applications, String(f.applications)],
        [t.funnel.approved, String(f.approved)],
        [t.funnel.enrolled, String(f.enrolled)],
      ],
    ),
    source: screenLink(env, "command-centre"),
    more: links(
      screenLink(
        env,
        "owner-reports",
        {},
        { period: "month", month: range.from.slice(0, 7) },
      ),
    ),
    facts: { ...f },
  });
}

export { visibleStudent };
