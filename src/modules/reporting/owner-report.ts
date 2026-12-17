import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  collectionsByMethod,
  outstandingByBranchProgram,
  overdueAccounts,
  type OverdueAccountRow,
} from "@/modules/finance/reports";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { admissionsFunnel, attendanceByDay, type Funnel } from "./charts";
import {
  branchScopeSql,
  missingRegisters,
  programScopeSql,
  type MissingRegister,
} from "./command-centre";

/**
 * Daily and monthly owner reports (Phase 45, ADR-0054). One page of figures for a day or a month, filtered by branch,
 * program, section or batch (the section and batch filters narrow attendance and results; money and admissions are
 * per branch and program). `reports.view` opens it; each section also needs its module's permission (null without).
 * `reports.export` downloads it as CSV, audited with the filter (never the figures or names).
 */
export type OwnerReportFilter = {
  period: "day" | "month";
  /** YYYY-MM-DD for a day, YYYY-MM for a month. */
  value: string;
  from: string;
  to: string;
  branchId: string | null;
  programId: string | null;
  sectionId: string | null;
  batchId: string | null;
};

export class OwnerReportFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerReportFilterError";
  }
}

const optionalId = z.preprocess(
  (v) => (v === "" || v === undefined ? null : v),
  z.uuid().nullable(),
);

/** Reads the filter from the query string. Defaults: today. A branch outside the person's scope is refused. */
export function parseOwnerReportFilter(
  context: AccessContext,
  input: Record<string, string | undefined>,
  today: string,
): OwnerReportFilter {
  assertCan(context, "reports.view");
  const period = input.period === "month" ? "month" : "day";
  const value =
    period === "month"
      ? (input.month ?? today.slice(0, 7))
      : (input.day ?? today);
  const ok =
    period === "month"
      ? /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
      : z.iso.date().safeParse(value).success;
  if (!ok) throw new OwnerReportFilterError("Choose a valid date or month.");
  let from = value;
  let to = value;
  if (period === "month") {
    from = `${value}-01`;
    const [y, m] = value.split("-").map(Number) as [number, number];
    to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  if (from > today)
    throw new OwnerReportFilterError("A report cannot be for the future.");
  if (to > today) to = today;
  const ids = {
    branchId: optionalId.safeParse(input.branch),
    programId: optionalId.safeParse(input.program),
    sectionId: optionalId.safeParse(input.section),
    batchId: optionalId.safeParse(input.batch),
  };
  for (const parsed of Object.values(ids))
    if (!parsed.success) throw new OwnerReportFilterError("Unknown filter.");
  const branchId = ids.branchId.data ?? null;
  if (branchId && !canAccessBranch(context, branchId))
    throw new AccessDeniedError();
  return {
    period,
    value,
    from,
    to,
    branchId,
    programId: ids.programId.data ?? null,
    sectionId: ids.sectionId.data ?? null,
    batchId: ids.batchId.data ?? null,
  };
}

export type OwnerReport = {
  filter: OwnerReportFilter;
  attendance: {
    submittedRegisters: number;
    draftRegisters: number;
    marks: number;
    percent: number | null;
    missing: MissingRegister[] | null;
  } | null;
  staff: {
    present: number;
    absent: number;
    halfDay: number;
    leaveMarks: number;
    approvedLeave: number;
    pendingLeave: number;
  } | null;
  collections: {
    byMethod: { method: string; count: number; totalPaise: number }[];
    totalPaise: number;
    reversedPaise: number;
  } | null;
  outstanding: {
    outstandingPaise: number;
    overduePaise: number;
    openInvoices: number;
    overdueAccounts: OverdueAccountRow[];
  } | null;
  admissions: Funnel | null;
  results: {
    draft: number;
    submitted: number;
    approved: number;
    published: number;
    publications: number;
  } | null;
  complaints: { raised: number; resolved: number; openNow: number } | null;
  work: {
    tasksCreated: number | null;
    tasksCompleted: number | null;
    tasksOverdue: number | null;
    approvalsRequested: number | null;
    approvalsDecided: number | null;
    approvalsPending: number | null;
  };
};

export async function ownerReport(
  db: Database,
  context: AccessContext,
  filter: OwnerReportFilter,
): Promise<OwnerReport> {
  assertCan(context, "reports.view");
  const t = context.tenantId;
  const range = { from: filter.from, to: filter.to };
  const groupSql = (alias: string) =>
    sql`${filter.sectionId ? sql`and ${sql.raw(alias)}.section_id = ${filter.sectionId}::uuid` : sql``} ${filter.batchId ? sql`and ${sql.raw(alias)}.batch_id = ${filter.batchId}::uuid` : sql``}`;
  const branch = (column: string) =>
    branchScopeSql(context, filter, sql.raw(column));
  const program = (column: string) => programScopeSql(filter, sql.raw(column));
  const tz = sql`(select coalesce((select timezone from tenant_settings where tenant_id = ${t}), 'UTC'))`;
  const inRange = (column: string) =>
    sql`(${sql.raw(column)} at time zone ${tz})::date between ${filter.from}::date and ${filter.to}::date`;

  // Attendance
  let attendance: OwnerReport["attendance"] = null;
  const byDay = await attendanceByDay(db, context, range, filter);
  if (byDay) {
    const r = await db.execute<{ submitted: string; draft: string }>(sql`
      select count(*) filter (where s.status = 'submitted')::text as submitted,
             count(*) filter (where s.status = 'draft')::text as draft
      from attendance_sessions s
      where s.tenant_id = ${t} and s.session_date between ${filter.from}::date and ${filter.to}::date
        and ${branch("s.branch_id")} and ${program("s.branch_program_id")} ${groupSql("s")}`);
    const marks = byDay.reduce((n, d) => n + d.marks, 0);
    const attended = byDay.reduce(
      (n, d) => n + (d.percent === null ? 0 : (d.percent * d.marks) / 100),
      0,
    );
    const missing =
      filter.period === "day"
        ? (await missingRegisters(db, context, filter.from, filter))!.filter(
            (m) =>
              (!filter.sectionId || m.sectionId === filter.sectionId) &&
              (!filter.batchId || m.batchId === filter.batchId),
          )
        : null;
    attendance = {
      submittedRegisters: Number(r.rows[0]?.submitted ?? 0),
      draftRegisters: Number(r.rows[0]?.draft ?? 0),
      marks,
      percent: marks === 0 ? null : Math.round((attended * 100) / marks),
      missing,
    };
  }

  // Staff attendance and leave
  let staff: OwnerReport["staff"] = null;
  if (can(context, "staff_attendance.mark") || can(context, "leave.decide")) {
    const r = await db.execute<Record<string, string>>(sql`
      select
        (select count(*) from staff_attendance a
          where a.tenant_id = ${t} and a.day between ${filter.from}::date and ${filter.to}::date and a.status = 'present'
            and ${branch("a.branch_id")})::text as present,
        (select count(*) from staff_attendance a
          where a.tenant_id = ${t} and a.day between ${filter.from}::date and ${filter.to}::date and a.status = 'absent'
            and ${branch("a.branch_id")})::text as absent,
        (select count(*) from staff_attendance a
          where a.tenant_id = ${t} and a.day between ${filter.from}::date and ${filter.to}::date and a.status = 'half_day'
            and ${branch("a.branch_id")})::text as half_day,
        (select count(*) from staff_attendance a
          where a.tenant_id = ${t} and a.day between ${filter.from}::date and ${filter.to}::date and a.status = 'leave'
            and ${branch("a.branch_id")})::text as leave_marks,
        (select count(*) from leave_requests l
          where l.tenant_id = ${t} and l.status = 'approved' and l.starts_on <= ${filter.to}::date
            and l.ends_on >= ${filter.from}::date and ${branch("l.branch_id")})::text as approved,
        (select count(*) from leave_requests l
          where l.tenant_id = ${t} and l.status = 'requested' and ${branch("l.branch_id")})::text as pending`);
    const row = r.rows[0] ?? {};
    staff = {
      present: Number(row.present ?? 0),
      absent: Number(row.absent ?? 0),
      halfDay: Number(row.half_day ?? 0),
      leaveMarks: Number(row.leave_marks ?? 0),
      approvedLeave: Number(row.approved ?? 0),
      pendingLeave: Number(row.pending ?? 0),
    };
  }

  // Money
  let collections: OwnerReport["collections"] = null;
  let outstanding: OwnerReport["outstanding"] = null;
  if (can(context, "fees.read")) {
    const narrow = { branchId: filter.branchId, programId: filter.programId };
    const [methods, owed, overdue] = await Promise.all([
      collectionsByMethod(db, context, range),
      outstandingByBranchProgram(db, context, narrow),
      overdueAccounts(db, context, narrow, 25),
    ]);
    collections = {
      byMethod: methods.rows.map((r) => ({
        method: r.key,
        count: r.count,
        totalPaise: r.totalPaise,
      })),
      totalPaise: methods.total.totalPaise,
      reversedPaise: methods.reversed.totalPaise,
    };
    outstanding = {
      outstandingPaise: owed.total.outstandingPaise,
      overduePaise: owed.total.overduePaise,
      openInvoices: owed.total.openInvoices,
      overdueAccounts: overdue.rows,
    };
  }

  const admissions = await admissionsFunnel(db, context, range, filter);

  // Results
  let results: OwnerReport["results"] = null;
  if (can(context, "exams.read")) {
    const r = await db.execute<Record<string, string>>(sql`
      select
        count(*) filter (where ms.status = 'draft')::text as draft,
        count(*) filter (where ms.status = 'submitted')::text as submitted,
        count(*) filter (where ms.status = 'in_review')::text as approved,
        count(*) filter (where ms.status = 'published')::text as published,
        (select count(*) from result_publications rp
          where rp.tenant_id = ${t} and ${inRange("rp.published_at")}
            and ${branch("rp.branch_id")} and ${program("rp.branch_program_id")} ${groupSql("rp")})::text as publications
      from mark_sheets ms
      join examination_subjects es on es.tenant_id = ms.tenant_id and es.id = ms.examination_subject_id
      where ms.tenant_id = ${t}
        and (es.held_on between ${filter.from}::date and ${filter.to}::date
             or ${inRange("ms.updated_at")})
        and ${branch("ms.branch_id")} and ${program("ms.branch_program_id")} ${groupSql("ms")}`);
    const row = r.rows[0] ?? {};
    results = {
      draft: Number(row.draft ?? 0),
      submitted: Number(row.submitted ?? 0),
      approved: Number(row.approved ?? 0),
      published: Number(row.published ?? 0),
      publications: Number(row.publications ?? 0),
    };
  }

  // Complaints
  let complaints: OwnerReport["complaints"] = null;
  if (can(context, "complaints.read")) {
    const r = await db.execute<Record<string, string>>(sql`
      select
        count(*) filter (where ${inRange("f.created_at")})::text as raised,
        count(*) filter (where f.resolved_at is not null and ${inRange("f.resolved_at")})::text as resolved,
        count(*) filter (where f.status in ('open', 'in_progress'))::text as open_now
      from family_requests f
      where f.tenant_id = ${t} and ${branch("f.branch_id")}`);
    const row = r.rows[0] ?? {};
    complaints = {
      raised: Number(row.raised ?? 0),
      resolved: Number(row.resolved ?? 0),
      openNow: Number(row.open_now ?? 0),
    };
  }

  // Tasks and approvals
  const work: OwnerReport["work"] = {
    tasksCreated: null,
    tasksCompleted: null,
    tasksOverdue: null,
    approvalsRequested: null,
    approvalsDecided: null,
    approvalsPending: null,
  };
  const allScope = context.branchScope.kind === "all" && !filter.branchId;
  const nullableBranch = (column: string) =>
    allScope ? sql`true` : branch(column);
  if (can(context, "tasks.manage")) {
    const r = await db.execute<Record<string, string>>(sql`
      select
        count(*) filter (where ${inRange("k.created_at")})::text as created,
        count(*) filter (where k.completed_at is not null and ${inRange("k.completed_at")})::text as completed,
        count(*) filter (where k.status in ('open', 'in_progress', 'completed') and k.due_on < ${filter.to}::date)::text as overdue
      from tasks k
      where k.tenant_id = ${t} and ${nullableBranch("k.branch_id")}`);
    const row = r.rows[0] ?? {};
    work.tasksCreated = Number(row.created ?? 0);
    work.tasksCompleted = Number(row.completed ?? 0);
    work.tasksOverdue = Number(row.overdue ?? 0);
  }
  if (can(context, "approvals.decide")) {
    const r = await db.execute<Record<string, string>>(sql`
      select
        count(*) filter (where ${inRange("a.created_at")})::text as requested,
        count(*) filter (where a.decided_at is not null and ${inRange("a.decided_at")})::text as decided,
        count(*) filter (where a.status = 'pending')::text as pending
      from approval_requests a
      where a.tenant_id = ${t} and ${nullableBranch("a.branch_id")}`);
    const row = r.rows[0] ?? {};
    work.approvalsRequested = Number(row.requested ?? 0);
    work.approvalsDecided = Number(row.decided ?? 0);
    work.approvalsPending = Number(row.pending ?? 0);
  }

  return {
    filter,
    attendance,
    staff,
    collections,
    outstanding,
    admissions,
    results,
    complaints,
    work,
  };
}

/** The report as CSV rows: section, measure, value (money in rupees with paise). */
export function ownerReportRows(report: OwnerReport): string[][] {
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  const rows: string[][] = [["section", "measure", "value"]];
  const add = (section: string, measure: string, value: unknown) =>
    rows.push([section, measure, value === null ? "" : String(value)]);
  const f = report.filter;
  add("filter", "period", f.period);
  add("filter", "from", f.from);
  add("filter", "to", f.to);
  if (report.attendance) {
    const a = report.attendance;
    add("attendance", "submitted registers", a.submittedRegisters);
    add("attendance", "draft registers", a.draftRegisters);
    add("attendance", "marks", a.marks);
    add("attendance", "attended percent", a.percent);
    for (const m of a.missing ?? [])
      add(
        "attendance",
        `not submitted: ${m.branchName} ${m.groupName}`,
        m.teacherName ?? "",
      );
  }
  if (report.staff)
    for (const [k, v] of Object.entries(report.staff)) add("staff", k, v);
  if (report.collections) {
    for (const m of report.collections.byMethod)
      add(
        "collections",
        `${m.method} (${m.count} payments)`,
        rupees(m.totalPaise),
      );
    add("collections", "total", rupees(report.collections.totalPaise));
    add("collections", "reversed", rupees(report.collections.reversedPaise));
  }
  if (report.outstanding) {
    const o = report.outstanding;
    add("outstanding", "outstanding", rupees(o.outstandingPaise));
    add("outstanding", "overdue", rupees(o.overduePaise));
    add("outstanding", "open invoices", o.openInvoices);
    for (const a of o.overdueAccounts)
      add(
        "overdue accounts",
        `${a.studentName} (${a.branchName}, ${a.programName}, since ${a.oldestDueOn})`,
        rupees(a.overduePaise),
      );
  }
  if (report.admissions)
    for (const [k, v] of Object.entries(report.admissions))
      add("admissions", k, v);
  if (report.results)
    for (const [k, v] of Object.entries(report.results)) add("results", k, v);
  if (report.complaints)
    for (const [k, v] of Object.entries(report.complaints))
      add("complaints", k, v);
  for (const [k, v] of Object.entries(report.work))
    if (v !== null) add("tasks and approvals", k, v);
  return rows;
}

/** Builds the report for download (`reports.export`) and audits the download with its filter. */
export async function exportOwnerReport(
  db: Database,
  context: AccessContext,
  filter: OwnerReportFilter,
): Promise<string[][]> {
  assertCan(context, "reports.export");
  const report = await ownerReport(db, context, filter);
  const rows = ownerReportRows(report);
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    requestId: context.requestId ?? null,
    action: "report.exported",
    resourceType: "tenant",
    resourceId: context.tenantId,
    newValues: {
      period: filter.period,
      from: filter.from,
      to: filter.to,
      branchId: filter.branchId,
      programId: filter.programId,
      sectionId: filter.sectionId,
      batchId: filter.batchId,
      rows: rows.length - 1,
      includesNames: (report.outstanding?.overdueAccounts.length ?? 0) > 0,
    },
  });
  return rows;
}

/** Sections and batches in my branches, for the report's filter. */
export async function reportGroupOptions(
  db: Database,
  context: AccessContext,
): Promise<{
  sections: { id: string; name: string }[];
  batches: { id: string; name: string }[];
}> {
  assertCan(context, "reports.view");
  const t = context.tenantId;
  const none = { branchId: null };
  const sections = await db.execute<{ id: string; name: string }>(sql`
    select sec.id, c.name || ' ' || sec.name || ' (' || br.name || ')' as name
    from school_sections sec
    join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    join branches br on br.tenant_id = sec.tenant_id and br.id = sec.branch_id
    where sec.tenant_id = ${t} and sec.archived_at is null
      and ${branchScopeSql(context, none, sql`sec.branch_id`)}
    order by br.name, c.sort_order, c.name, sec.name`);
  const batches = await db.execute<{ id: string; name: string }>(sql`
    select b.id, b.name || ' (' || br.name || ')' as name
    from coaching_batches b
    join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    join branches br on br.tenant_id = co.tenant_id and br.id = co.branch_id
    where b.tenant_id = ${t} and b.archived_at is null
      and ${branchScopeSql(context, none, sql`co.branch_id`)}
    order by br.name, b.name`);
  return { sections: sections.rows, batches: batches.rows };
}
