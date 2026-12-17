import Link from "next/link";
import type { ReactNode } from "react";
import { GetFilterForm } from "@/components/reporting/filter-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  dashboardFilterOptions,
  dashboardToday,
  OwnerReportFilterError,
  ownerReport,
  parseOwnerReportFilter,
  reportGroupOptions,
  type OwnerReportFilter,
} from "@/modules/reporting";

export const dynamic = "force-dynamic";

const m = messages.ownerReport;
const c = messages.commandCentre;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-md border border-slate-300 p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">{children}</dl>
    </section>
  );
}
function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="text-right font-medium tabular-nums">{value}</dd>
    </>
  );
}

/** Daily and monthly owner reports (Phase 45, ADR-0054). */
export default async function OwnerReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requirePermission("reports.view");
  const db = getDb();
  const q = await searchParams;
  const today = await dashboardToday(db, access);
  let problem: string | null = null;
  let filter: OwnerReportFilter;
  try {
    filter = parseOwnerReportFilter(access, q, today);
  } catch (error) {
    if (error instanceof OwnerReportFilterError) problem = error.message;
    else if (error instanceof AccessDeniedError)
      problem = messages.dashboard.branchDenied;
    else throw error;
    filter = parseOwnerReportFilter(access, {}, today);
  }
  const [report, options, groups] = await Promise.all([
    ownerReport(db, access, filter),
    dashboardFilterOptions(db, access),
    reportGroupOptions(db, access),
  ]);
  const query = new URLSearchParams(
    Object.entries({
      period: filter.period,
      [filter.period]: filter.value,
      branch: filter.branchId ?? "",
      program: filter.programId ?? "",
      section: filter.sectionId ?? "",
      batch: filter.batchId ?? "",
    }).filter(([, v]) => v !== ""),
  ).toString();
  const {
    attendance,
    staff,
    collections,
    outstanding,
    admissions,
    results,
    complaints,
    work,
  } = report;

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      <nav className="flex flex-wrap gap-3" aria-label={m.period}>
        {(["day", "month"] as const).map((p) => (
          <Link
            key={p}
            href={`/admin/reports?period=${p}`}
            aria-current={filter.period === p ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-md border px-3 ${
              filter.period === p
                ? "border-indigo-700 bg-indigo-50 font-medium"
                : "border-slate-300"
            }`}
          >
            {p === "day" ? m.daily : m.monthly}
          </Link>
        ))}
      </nav>
      <GetFilterForm
        submitLabel={m.show}
        hidden={{ period: filter.period }}
        inputs={[
          filter.period === "day"
            ? {
                name: "day",
                label: m.day,
                type: "date",
                value: filter.value,
                max: today,
              }
            : {
                name: "month",
                label: m.month,
                type: "month",
                value: filter.value,
                max: today.slice(0, 7),
              },
        ]}
        selects={[
          {
            name: "branch",
            label: c.branch,
            value: filter.branchId ?? "",
            options: options.branches,
            emptyLabel: c.allBranches,
          },
          {
            name: "program",
            label: c.program,
            value: filter.programId ?? "",
            options: options.programs,
            emptyLabel: c.allPrograms,
          },
          {
            name: "section",
            label: m.section,
            value: filter.sectionId ?? "",
            options: groups.sections,
            emptyLabel: m.allSections,
          },
          {
            name: "batch",
            label: m.batch,
            value: filter.batchId ?? "",
            options: groups.batches,
            emptyLabel: m.allBatches,
          },
        ]}
      />
      {problem ? <Alert variant="error">{problem}</Alert> : null}
      <p className="text-slate-700">
        {m.range.replace("{from}", filter.from).replace("{to}", filter.to)}
      </p>
      {can(access, "reports.export") ? (
        <p className="flex flex-wrap items-center gap-3">
          <a
            href={`/admin/reports/export?${query}`}
            className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium"
          >
            {m.download}
          </a>
          <span className="text-sm text-slate-700">{m.downloadNote}</span>
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {attendance ? (
          <Section title={m.attendance}>
            <Row
              label={m.submittedRegisters}
              value={attendance.submittedRegisters}
            />
            <Row label={m.draftRegisters} value={attendance.draftRegisters} />
            <Row label={m.marks} value={attendance.marks} />
            <Row
              label={m.attended}
              value={
                attendance.percent === null
                  ? c.noData
                  : `${attendance.percent}%`
              }
            />
            {attendance.missing?.map((x) => (
              <Row
                key={`${x.sectionId}${x.batchId}`}
                label={`${m.missing}: ${x.branchName} ${x.groupName}`}
                value={x.teacherName ?? c.noTeacher}
              />
            ))}
          </Section>
        ) : null}
        {staff ? (
          <Section title={m.staff}>
            <Row label={m.present} value={staff.present} />
            <Row label={m.absent} value={staff.absent} />
            <Row label={m.halfDay} value={staff.halfDay} />
            <Row label={m.leaveMarks} value={staff.leaveMarks} />
            <Row label={m.approvedLeave} value={staff.approvedLeave} />
            <Row label={m.pendingLeave} value={staff.pendingLeave} />
          </Section>
        ) : null}
        {collections ? (
          <Section title={m.collections}>
            {collections.byMethod.map((x) => (
              <Row
                key={x.method}
                label={`${m.methods[x.method as keyof typeof m.methods] ?? x.method} (${x.count})`}
                value={formatPaise(x.totalPaise)}
              />
            ))}
            <Row label={m.total} value={formatPaise(collections.totalPaise)} />
            <Row
              label={m.reversed}
              value={formatPaise(collections.reversedPaise)}
            />
          </Section>
        ) : null}
        {outstanding ? (
          <Section title={m.outstanding}>
            <Row
              label={m.outstandingTotal}
              value={formatPaise(outstanding.outstandingPaise)}
            />
            <Row
              label={m.overdueTotal}
              value={formatPaise(outstanding.overduePaise)}
            />
            <Row label={m.openInvoices} value={outstanding.openInvoices} />
            {outstanding.overdueAccounts.length > 0 ? (
              <dt className="col-span-2 pt-2 font-medium">
                {m.overdueAccounts}
              </dt>
            ) : null}
            {outstanding.overdueAccounts.map((a) => (
              <Row
                key={a.feeAccountId}
                label={`${a.studentName} · ${a.branchName}, ${a.programName} · ${m.since.replace("{date}", a.oldestDueOn)}`}
                value={
                  <Link
                    href={`/admin/fees/accounts/${a.feeAccountId}`}
                    className="underline"
                  >
                    {formatPaise(a.overduePaise)}
                  </Link>
                }
              />
            ))}
          </Section>
        ) : null}
        {admissions ? (
          <Section title={m.admissions}>
            <Row label={c.funnelEnquiries} value={admissions.enquiries} />
            <Row label={c.funnelApplications} value={admissions.applications} />
            <Row label={c.funnelApproved} value={admissions.approved} />
            <Row label={c.funnelEnrolled} value={admissions.enrolled} />
          </Section>
        ) : null}
        {results ? (
          <Section title={m.results}>
            <Row label={m.draftSheets} value={results.draft} />
            <Row label={m.submittedSheets} value={results.submitted} />
            <Row label={m.approvedSheets} value={results.approved} />
            <Row label={m.publishedSheets} value={results.published} />
            <Row label={m.publications} value={results.publications} />
          </Section>
        ) : null}
        {complaints ? (
          <Section title={m.complaints}>
            <Row label={m.raised} value={complaints.raised} />
            <Row label={m.resolved} value={complaints.resolved} />
            <Row label={m.openNow} value={complaints.openNow} />
          </Section>
        ) : null}
        {work.tasksCreated !== null || work.approvalsRequested !== null ? (
          <Section title={m.work}>
            {work.tasksCreated !== null ? (
              <>
                <Row label={m.tasksCreated} value={work.tasksCreated} />
                <Row label={m.tasksCompleted} value={work.tasksCompleted} />
                <Row label={m.tasksOverdue} value={work.tasksOverdue} />
              </>
            ) : null}
            {work.approvalsRequested !== null ? (
              <>
                <Row
                  label={m.approvalsRequested}
                  value={work.approvalsRequested}
                />
                <Row label={m.approvalsDecided} value={work.approvalsDecided} />
                <Row label={m.approvalsPending} value={work.approvalsPending} />
              </>
            ) : null}
          </Section>
        ) : null}
      </div>
    </div>
  );
}
