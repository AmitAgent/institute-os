import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import {
  DashboardFilterForm,
  LiveBadge,
  Metric,
  MetricCard,
} from "@/components/reporting/dashboard-parts";
import { MoneyTile } from "@/components/finance/money-tile";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { PageHeader } from "@/components/ui/page-header";
import { ButtonLink } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import { messageUsage } from "@/modules/notifications/deliveries";
import {
  attendanceMetrics,
  dashboardFilterOptions,
  dashboardToday,
  DashboardRangeError,
  financeMetrics,
  workMetrics,
  freshness,
  parseDashboardFilter,
  studentMetrics,
  type DashboardFilter,
} from "@/modules/reporting";
import { getOwnStaffProfileId } from "@/modules/staff";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const w = messages.whatsapp;
const m = messages.dashboard;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const text = (v: string | string[] | undefined) =>
  typeof v === "string" && v !== "" ? v : undefined;

/**
 * The admin home and owner dashboard (Phase 28). Cards appear only with the permission of the module behind them,
 * so each person sees the numbers they could already see elsewhere, for their branches.
 */
export default async function AdminHome({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const params = await searchParams;
  const timeZone = (await requireTenant()).settings.timezone;
  const today = await dashboardToday(db, access);

  let problem: string | null = null;
  let filter: DashboardFilter;
  try {
    filter = parseDashboardFilter(
      access,
      {
        from: text(params.from),
        to: text(params.to),
        branch: text(params.branch),
        program: text(params.program),
      },
      today,
    );
  } catch (error) {
    if (error instanceof DashboardRangeError)
      problem = m.rangeError.replace("{message}", error.message);
    else if (error instanceof AccessDeniedError) problem = m.branchDenied;
    else throw error;
    filter = parseDashboardFilter(access, {}, today);
  }

  const showStudents = can(access, "students.read");
  const showAttendance = can(access, "attendance.review");
  const showFinance = can(access, "fees.read");
  const [ownProfileId, options, students, attendance, usage, finance, work] =
    await Promise.all([
      getOwnStaffProfileId(db, access),
      dashboardFilterOptions(db, access),
      showStudents ? studentMetrics(db, access, filter) : null,
      showAttendance ? attendanceMetrics(db, access, filter) : null,
      // Paid WhatsApp messages this month (Phase 25B.2): owner only (`messages.usage`).
      can(access, "messages.usage") ? messageUsage(db, access, timeZone) : null,
      showFinance ? financeMetrics(db, access, filter) : null,
      workMetrics(db, access, filter, today),
    ]);
  const showWork = work.pendingApprovals !== null || work.openTasks !== null;
  const live = freshness(filter, today) === "live";
  const period = m.rangeLabel
    .replace("{from}", formatDay(filter.from))
    .replace("{to}", formatDay(filter.to));
  const query = new URLSearchParams({
    from: filter.from,
    to: filter.to,
    ...(filter.branchId ? { branch: filter.branchId } : {}),
  }).toString();
  const anything = students || attendance || usage || finance || showWork;

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={m.title}
        badge={anything ? <LiveBadge live={live} /> : null}
        description={anything ? m.intro : undefined}
        actions={
          <>
            {ownProfileId ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/staff/${ownProfileId}`}
              >
                {messages.staff.myProfile}
              </ButtonLink>
            ) : null}
            {can(access, "reports.view") ? (
              <ButtonLink href="/admin/command-centre">
                {messages.commandCentre.title}
              </ButtonLink>
            ) : null}
          </>
        }
      />
      {problem ? <Alert variant="error">{problem}</Alert> : null}
      {finance || attendance || students ? (
        <StatGrid>
          {finance ? (
            <>
              <MoneyTile
                label={m.tiles.collected}
                paise={finance.collected.totalPaise}
              />
              <MoneyTile
                label={m.finance.outstanding}
                paise={finance.outstanding.outstandingPaise}
              />
            </>
          ) : null}
          {attendance ? (
            <StatTile
              label={m.attendance.heading}
              value={
                attendance.attendedPercent === null
                  ? "–"
                  : `${attendance.attendedPercent}%`
              }
              note={
                attendance.attendedPercent === null
                  ? m.attendance.noMarks
                  : m.tiles.attended
              }
            />
          ) : null}
          {students ? (
            <StatTile
              label={m.students.active}
              value={students.activeStudents.toLocaleString("en-IN")}
              note={m.nowLabel}
            />
          ) : null}
        </StatGrid>
      ) : null}
      {students || attendance || finance ? (
        <DashboardFilterForm
          from={filter.from}
          to={filter.to}
          branchId={filter.branchId ?? ""}
          programId={filter.programId ?? ""}
          branches={options.branches}
          programs={options.programs}
        />
      ) : null}
      {!anything ? <Alert variant="info">{m.nothingToShow}</Alert> : null}
      <div className="grid gap-stack md:grid-cols-2 xl:grid-cols-3">
        {showWork ? (
          <MetricCard
            id="work"
            heading={m.approvals.heading}
            period={m.nowLabel}
            link={null}
          >
            {work.pendingApprovals !== null ? (
              <Metric
                label={m.approvals.pending}
                value={work.pendingApprovals}
              />
            ) : null}
            {work.openTasks !== null ? (
              <>
                <Metric label={m.approvals.openTasks} value={work.openTasks} />
                <Metric
                  label={m.approvals.overdueTasks}
                  value={work.overdueTasks ?? 0}
                />
              </>
            ) : null}
            <dt className="col-span-2 flex flex-wrap gap-x-6">
              {work.pendingApprovals !== null ? (
                <Link
                  href="/admin/approvals"
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.approvals.approvalsLink}
                </Link>
              ) : null}
              {work.openTasks !== null ? (
                <Link
                  href="/admin/tasks"
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.approvals.tasksLink}
                </Link>
              ) : null}
            </dt>
          </MetricCard>
        ) : null}
        {finance ? (
          <MetricCard
            id="finance"
            heading={m.finance.heading}
            period={period}
            link={{
              href: `/admin/fees/reports?from=${filter.from}&to=${filter.to}`,
              label: m.finance.link,
            }}
          >
            <Metric
              label={m.finance.collected}
              value={formatPaise(finance.collected.totalPaise)}
            />
            <Metric
              label={m.finance.payments}
              value={finance.collected.count}
            />
            <Metric
              label={m.finance.reversed}
              value={formatPaise(finance.reversed.totalPaise)}
            />
            <Metric
              label={m.finance.outstanding}
              value={formatPaise(finance.outstanding.outstandingPaise)}
              note={m.asOfLabel.replace(
                "{date}",
                formatDay(finance.outstanding.asOf),
              )}
            />
            <Metric
              label={m.finance.overdue}
              value={formatPaise(finance.outstanding.overduePaise)}
            />
            <Metric
              label={m.finance.openInvoices}
              value={finance.outstanding.openInvoices}
            />
          </MetricCard>
        ) : null}
        {students ? (
          <MetricCard
            id="students"
            heading={m.students.heading}
            period={`${m.nowLabel} · ${period}`}
            link={{ href: "/admin/students", label: m.students.link }}
          >
            <Metric
              label={m.students.active}
              value={students.activeStudents}
              note={m.nowLabel}
            />
            <Metric
              label={m.students.activeEnrollments}
              value={students.activeEnrollments}
              note={m.nowLabel}
            />
            <Metric
              label={m.students.newEnrollments}
              value={students.newEnrollments}
            />
            <Metric label={m.students.left} value={students.leftEnrollments} />
          </MetricCard>
        ) : null}
        {attendance ? (
          <MetricCard
            id="attendance"
            heading={m.attendance.heading}
            period={period}
            link={{
              href: `/admin/attendance?${query}`,
              label: m.attendance.link,
            }}
          >
            <Metric label={m.attendance.sessions} value={attendance.sessions} />
            <Metric
              label={m.attendance.attended}
              value={
                attendance.attendedPercent === null
                  ? m.attendance.noMarks
                  : `${attendance.attendedPercent}%`
              }
            />
            <Metric
              label={m.attendance.present}
              value={attendance.marks.present}
            />
            <Metric label={m.attendance.late} value={attendance.marks.late} />
            <Metric
              label={m.attendance.absent}
              value={attendance.marks.absent}
            />
            <Metric label={m.attendance.leave} value={attendance.marks.leave} />
            <Metric
              label={m.attendance.drafts}
              value={attendance.draftSessions}
            />
          </MetricCard>
        ) : null}
        {usage ? (
          <MetricCard
            id="usage"
            heading={w.usageHeading}
            period={w.usageNote.replace("{month}", formatDay(usage.month))}
            link={null}
          >
            <Metric label={w.usageHanded} value={usage.handedToProvider} />
            <Metric label={w.usageDelivered} value={usage.delivered} />
            <Metric label={w.usageFailed} value={usage.failed} />
          </MetricCard>
        ) : null}
      </div>
    </div>
  );
}
