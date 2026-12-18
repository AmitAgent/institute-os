import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  ownerReport,
  parseOwnerReportFilter,
  type OwnerReport,
} from "@/modules/reporting";
import {
  part,
  table,
  type AssistantPart,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { fill } from "../text";
import { links, money, pct, rangeOf, screenLink } from "./common";

/**
 * “आज का पूरा हाल बताओ” (Phase 52): the Phase 45 owner report for today or a month, one row per area the person may
 * see (each section of the report checks its own permission and is null without it).
 */
function rowsOf(env: ToolEnv, r: OwnerReport) {
  const { t } = env;
  const rows: Cell[][] = [];
  const facts: Record<string, number> = {};
  const add = (label: string, value: string, href?: string | null) =>
    rows.push([href ? { text: label, href } : label, value]);
  if (r.attendance) {
    add(
      t.summary.attendance,
      fill(t.summary.attendanceValue, {
        percent: pct(r.attendance.percent),
        registers: r.attendance.submittedRegisters,
        missing: r.attendance.missing?.length ?? 0,
      }),
      screenLink(env, "command-centre")?.href,
    );
    facts.attendancePercent = r.attendance.percent ?? 0;
    facts.missingRegisters = r.attendance.missing?.length ?? 0;
  }
  if (r.staff) {
    add(
      t.summary.staff,
      fill(t.summary.staffValue, {
        present: r.staff.present,
        absent: r.staff.absent,
        leave: r.staff.approvedLeave + r.staff.leaveMarks,
        pending: r.staff.pendingLeave,
      }),
      screenLink(env, "leave")?.href,
    );
    facts.staffPresent = r.staff.present;
    facts.staffAbsent = r.staff.absent;
  }
  if (r.collections) {
    add(
      t.summary.feesIn,
      money(r.collections.totalPaise),
      screenLink(env, "fee-reports")?.href,
    );
    facts.collectedPaise = r.collections.totalPaise;
  }
  if (r.outstanding) {
    add(
      t.summary.feesDue,
      fill(t.summary.feesDueValue, {
        outstanding: money(r.outstanding.outstandingPaise),
        overdue: money(r.outstanding.overduePaise),
      }),
      screenLink(env, "fee-reports")?.href,
    );
    facts.outstandingPaise = r.outstanding.outstandingPaise;
    facts.overduePaise = r.outstanding.overduePaise;
  }
  if (r.admissions) {
    add(
      t.summary.admissions,
      fill(t.funnelLine, { ...r.admissions }),
      screenLink(env, "enquiries")?.href,
    );
    facts.enquiries = r.admissions.enquiries;
    facts.enrolled = r.admissions.enrolled;
  }
  if (r.results) {
    add(
      t.summary.results,
      fill(t.summary.resultsValue, {
        submitted: r.results.submitted,
        approved: r.results.approved,
        published: r.results.publications,
      }),
      screenLink(env, "exams")?.href,
    );
    facts.resultsPublished = r.results.publications;
  }
  if (r.complaints) {
    add(
      t.summary.requests,
      fill(t.summary.requestsValue, {
        raised: r.complaints.raised,
        resolved: r.complaints.resolved,
        open: r.complaints.openNow,
      }),
      screenLink(env, "requests")?.href,
    );
    facts.openRequests = r.complaints.openNow;
  }
  const w = r.work;
  if (w.tasksOverdue !== null || w.approvalsPending !== null) {
    add(
      t.summary.work,
      fill(t.summary.workValue, {
        overdue: w.tasksOverdue ?? "—",
        approvals: w.approvalsPending ?? "—",
      }),
      screenLink(env, "tasks")?.href,
    );
    facts.overdueTasks = w.tasksOverdue ?? 0;
  }
  return { rows, facts };
}

async function summary(env: ToolEnv, input: Record<string, string>) {
  if (!can(env.context, "reports.view")) throw new AccessDeniedError();
  const filter = parseOwnerReportFilter(env.context, input, env.today);
  return { filter, report: await ownerReport(env.db, env.context, filter) };
}

export async function todaySummary(
  env: ToolEnv,
  call: CallOf<"todaySummary">,
): Promise<AssistantPart> {
  const { t } = env;
  const { report } = await summary(env, { period: "day", day: env.today });
  const { rows, facts } = rowsOf(env, report);
  return part(call.tool, {
    title: fill(t.todayTitle, { day: env.today }),
    table: table([t.col.what, t.col.value], rows),
    source: screenLink(
      env,
      "owner-reports",
      {},
      { period: "day", day: env.today },
    ),
    more: links(
      screenLink(env, "command-centre"),
      can(env.context, "reports.export")
        ? {
            href: `/admin/reports/export?period=day&day=${env.today}`,
            label: t.downloadCsv,
          }
        : null,
    ),
    facts,
  });
}

export async function monthSummary(
  env: ToolEnv,
  call: CallOf<"monthSummary">,
): Promise<AssistantPart> {
  const { t } = env;
  const month = rangeOf(env, call.args.period, "this_month").from.slice(0, 7);
  const { report } = await summary(env, { period: "month", month });
  const { rows, facts } = rowsOf(env, report);
  return part(call.tool, {
    title: fill(t.monthTitle, { month }),
    table: table([t.col.what, t.col.value], rows),
    source: screenLink(env, "owner-reports", {}, { period: "month", month }),
    more: links(
      can(env.context, "reports.export")
        ? {
            href: `/admin/reports/export?period=month&month=${month}`,
            label: t.downloadCsv,
          }
        : null,
    ),
    facts,
  });
}
