import Link from "next/link";
import { BarList, ColumnChart } from "@/components/reporting/charts";
import { Metric, MetricCard } from "@/components/reporting/dashboard-parts";
import { GetFilterForm } from "@/components/reporting/filter-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { shiftDay } from "@/modules/attendance";
import { formatPaise } from "@/modules/finance";
import { formatDay } from "@/modules/finance/format";
import {
  dailyCollections,
  monthlyCollections,
  outstandingByBranchProgram,
} from "@/modules/finance/reports";
import { countOverdueFollowUps } from "@/modules/education/interventions";
import { lessonsNotRecorded } from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { can, canAccessBranch } from "@/modules/identity-access/policy";
import {
  admissionsFunnel,
  admissionsToday,
  attendanceByDay,
  branchScopeSql,
  complaintsNow,
  dashboardFilterOptions,
  dashboardToday,
  enrollmentsByMonth,
  financeMetrics,
  missingMarks,
  missingRegisters,
  resultsNow,
  staffToday,
  studentStrength,
  timetableNow,
  workMetrics,
  type CcFilter,
} from "@/modules/reporting";

export const dynamic = "force-dynamic";

const m = messages.commandCentre;
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * The owner's Command Centre (Phase 45, ADR-0054): one screen of live figures, each linking to its records. Every
 * card needs its module's permission and counts only the person's branches.
 */
export default async function CommandCentrePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; program?: string }>;
}) {
  const access = await requirePermission("reports.view");
  const db = getDb();
  const q = await searchParams;
  const today = await dashboardToday(db, access);
  const filter: CcFilter = {
    branchId:
      q.branch && UUID.test(q.branch) && canAccessBranch(access, q.branch)
        ? q.branch
        : null,
    programId: q.program && UUID.test(q.program) ? q.program : null,
  };
  const month = today.slice(0, 7);
  const [y, mo] = month.split("-").map(Number) as [number, number];
  const yearAgo = `${mo === 12 ? y : y - 1}-${String((mo % 12) + 1).padStart(2, "0")}`;
  const fees = can(access, "fees.read");
  const narrow = { branchId: filter.branchId, programId: filter.programId };
  const [
    options,
    registers,
    attendanceToday,
    marks,
    staff,
    money,
    admissions,
    complaints,
    results,
    work,
    timetable,
    lessons,
    followUps,
  ] = await Promise.all([
    dashboardFilterOptions(db, access),
    missingRegisters(db, access, today, filter),
    attendanceByDay(db, access, { from: today, to: today }, filter),
    missingMarks(db, access, today, filter),
    staffToday(db, access, today),
    fees
      ? financeMetrics(db, access, { from: today, to: today, ...narrow })
      : null,
    admissionsToday(db, access, today, filter),
    complaintsNow(db, access),
    resultsNow(db, access, today, filter),
    workMetrics(db, access, { branchId: filter.branchId }, today),
    timetableNow(db, access, today, filter),
    lessonsNotRecorded(db, access, today, (column) =>
      branchScopeSql(access, filter, column),
    ),
    countOverdueFollowUps(db, access),
  ]);
  const [attendanceTrend, daily, monthly, owed, strength, enrollments, funnel] =
    await Promise.all([
      attendanceByDay(
        db,
        access,
        { from: shiftDay(today, -13), to: today },
        filter,
      ),
      fees
        ? dailyCollections(
            db,
            access,
            { from: shiftDay(today, -29), to: today },
            narrow,
          )
        : null,
      fees
        ? monthlyCollections(db, access, { from: yearAgo, to: month })
        : null,
      fees ? outstandingByBranchProgram(db, access, narrow) : null,
      studentStrength(db, access, filter),
      enrollmentsByMonth(db, access, { from: yearAgo, to: month }, filter),
      admissionsFunnel(
        db,
        access,
        { from: shiftDay(today, -29), to: today },
        filter,
      ),
    ]);
  const now = m.asOf.replace("{date}", formatDay(today));
  const showWork = work.pendingApprovals !== null || work.openTasks !== null;
  const todayPercent = attendanceToday?.[0]?.percent ?? null;
  const anything =
    registers ||
    marks ||
    staff ||
    money ||
    admissions ||
    complaints ||
    results ||
    showWork ||
    timetable ||
    lessons ||
    followUps !== null;

  const marksByTeacher = new Map<string, NonNullable<typeof marks>>();
  for (const item of marks ?? []) {
    const key = item.teacherName ?? m.noTeacher;
    marksByTeacher.set(key, [...(marksByTeacher.get(key) ?? []), item]);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
        <Link
          href="/admin/reports"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.reportsLink}
        </Link>
      </div>
      <GetFilterForm
        submitLabel={m.apply}
        selects={[
          {
            name: "branch",
            label: m.branch,
            value: filter.branchId ?? "",
            options: options.branches,
            emptyLabel: m.allBranches,
          },
          {
            name: "program",
            label: m.program,
            value: filter.programId ?? "",
            options: options.programs,
            emptyLabel: m.allPrograms,
          },
        ]}
      />
      {!anything ? <Alert variant="info">{m.nothing}</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {registers ? (
          <section
            aria-labelledby="registers-heading"
            className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
          >
            <h2 id="registers-heading" className="text-lg font-semibold">
              {m.registersHeading}
            </h2>
            <p className="text-sm text-slate-700">
              {now} · {m.attendanceToday}:{" "}
              {todayPercent === null ? m.noMarksYet : `${todayPercent}%`}
            </p>
            {registers.length === 0 ? (
              <p>{m.registersNone}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {registers.map((r) => (
                  <li key={`${r.sectionId}${r.batchId}`}>
                    <span className="font-medium">
                      {r.branchName} · {r.groupName}
                    </span>{" "}
                    — {r.teacherName ?? m.noTeacher} (
                    {r.state === "draft" ? m.registerDraft : m.registerNone})
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/admin/attendance"
              className="inline-flex min-h-11 items-center underline"
            >
              {m.attendanceLink}
            </Link>
          </section>
        ) : null}

        {staff ? (
          <MetricCard
            id="staff"
            heading={m.staffHeading}
            period={now}
            live
            link={{ href: "/admin/leave", label: m.leaveLink }}
          >
            {staff.marks ? (
              <>
                <Metric label={m.present} value={staff.marks.present} />
                <Metric label={m.absent} value={staff.marks.absent} />
                <Metric label={m.halfDay} value={staff.marks.halfDay} />
                <Metric label={m.onLeave} value={staff.marks.onLeave} />
                <Metric label={m.unmarked} value={staff.marks.unmarked} />
              </>
            ) : null}
            {staff.pendingLeave !== null ? (
              <Metric label={m.pendingLeave} value={staff.pendingLeave} />
            ) : null}
            {staff.uncovered !== null ? (
              <Metric
                label={m.uncovered}
                value={staff.uncovered.reduce((n, u) => n + u.groups, 0)}
              />
            ) : null}
            {staff.uncovered?.map((u) => (
              <dt key={u.leaveId} className="col-span-2 text-sm">
                <Link href={`/admin/leave/${u.leaveId}`} className="underline">
                  {m.uncoveredLine
                    .replace("{name}", u.staffName)
                    .replace("{n}", String(u.groups))}
                </Link>
              </dt>
            ))}
            {staff.marks ? (
              <dt className="col-span-2">
                <Link
                  href="/admin/leave/attendance"
                  className="inline-flex min-h-11 items-center underline"
                >
                  {m.staffAttendanceLink}
                </Link>
              </dt>
            ) : null}
          </MetricCard>
        ) : null}

        {money ? (
          <MetricCard
            id="money"
            heading={m.moneyHeading}
            period={now}
            live
            link={{
              href: `/admin/fees/reports?from=${today}&to=${today}`,
              label: m.feesLink,
            }}
          >
            <Metric
              label={m.collected}
              value={formatPaise(money.collected.totalPaise)}
            />
            <Metric label={m.payments} value={money.collected.count} />
            <Metric
              label={m.outstanding}
              value={formatPaise(money.outstanding.outstandingPaise)}
            />
            <Metric
              label={m.overdue}
              value={formatPaise(money.outstanding.overduePaise)}
            />
          </MetricCard>
        ) : null}

        {admissions ? (
          <MetricCard
            id="admissions"
            heading={m.admissionsHeading}
            period={now}
            live
            link={{ href: "/admin/admissions", label: m.admissionsLink }}
          >
            <Metric label={m.newToday} value={admissions.newToday} />
            <Metric label={m.newWeek} value={admissions.newThisWeek} />
            <Metric label={m.followupsDue} value={admissions.followupsDue} />
            <Metric
              label={m.followupsOverdue}
              value={admissions.followupsOverdue}
            />
          </MetricCard>
        ) : null}

        {complaints ? (
          <MetricCard
            id="complaints"
            heading={m.complaintsHeading}
            period={now}
            live
            link={{
              href: "/admin/requests?show=overdue",
              label: m.requestsLink,
            }}
          >
            <Metric label={m.openRequests} value={complaints.open} />
            <Metric label={m.overdueRequests} value={complaints.overdue} />
            <Metric label={m.urgentRequests} value={complaints.urgent} />
          </MetricCard>
        ) : null}

        {results ? (
          <MetricCard
            id="results"
            heading={m.resultsHeading}
            period={now}
            live
            link={
              results.failedMessages !== null
                ? { href: "/admin/messages", label: m.messagesLink }
                : { href: "/admin/exams", label: m.examsLink }
            }
          >
            {results.awaitingReview !== null ? (
              <>
                <Metric
                  label={m.awaitingReview}
                  value={results.awaitingReview}
                />
                <Metric
                  label={m.awaitingPublication}
                  value={results.awaitingPublication ?? 0}
                />
              </>
            ) : null}
            {results.failedMessages !== null ? (
              <Metric label={m.failedMessages} value={results.failedMessages} />
            ) : null}
          </MetricCard>
        ) : null}

        {showWork ? (
          <MetricCard
            id="work"
            heading={m.workHeading}
            period={now}
            live
            link={
              work.pendingApprovals !== null
                ? { href: "/admin/approvals", label: m.approvalsLink }
                : { href: "/admin/tasks", label: m.tasksLink }
            }
          >
            {work.pendingApprovals !== null ? (
              <Metric
                label={m.pendingApprovals}
                value={work.pendingApprovals}
              />
            ) : null}
            {work.openTasks !== null ? (
              <>
                <Metric label={m.openTasks} value={work.openTasks} />
                <Metric label={m.overdueTasks} value={work.overdueTasks ?? 0} />
              </>
            ) : null}
          </MetricCard>
        ) : null}

        {lessons ? (
          <MetricCard
            id="lessons"
            heading={m.lessonsHeading}
            period={now}
            live
            link={{ href: "/admin/lessons", label: m.lessonsLink }}
          >
            {lessons.length === 0 ? (
              <Metric label={m.lessonsAllRecorded} value={0} />
            ) : (
              lessons.map((t) => (
                <Metric
                  key={t.teacherName}
                  label={t.teacherName}
                  value={t.expected - t.recorded}
                  note={m.lessonsOf
                    .replace("{recorded}", String(t.recorded))
                    .replace("{expected}", String(t.expected))}
                />
              ))
            )}
          </MetricCard>
        ) : null}

        {followUps !== null ? (
          <MetricCard
            id="follow-ups"
            heading={m.followUpsHeading}
            period={now}
            live
            link={{ href: "/admin/interventions", label: m.followUpsLink }}
          >
            <Metric label={m.followUpsOverdue} value={followUps} />
          </MetricCard>
        ) : null}

        {timetable ? (
          <MetricCard
            id="timetable"
            heading={m.timetableHeading}
            period={now}
            live
            link={{ href: "/admin/timetable", label: m.timetableLink }}
          >
            <Metric
              label={m.timetableChanged}
              value={timetable.changedThisWeek}
            />
            {staff?.uncovered ? (
              <Metric
                label={m.uncovered}
                value={staff.uncovered.reduce((n, u) => n + u.groups, 0)}
              />
            ) : null}
          </MetricCard>
        ) : null}
      </div>

      {marks ? (
        <section
          aria-labelledby="marks-heading"
          className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
        >
          <h2 id="marks-heading" className="text-lg font-semibold">
            {m.marksHeading}
          </h2>
          <p className="text-sm text-slate-700">{m.marksIntro}</p>
          {marks.length === 0 ? (
            <p>{m.marksNone}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {[...marksByTeacher].map(([teacher, items]) => (
                <li key={teacher}>
                  <p className="font-medium">
                    {teacher} ({items.length})
                  </p>
                  <ul className="ml-4 list-disc text-sm">
                    {items.map((x, i) => (
                      <li key={i}>
                        {m.marksLine
                          .replace("{exam}", x.examinationName)
                          .replace("{subject}", x.subjectName)
                          .replace("{group}", x.groupName)
                          .replace("{date}", x.heldOn)}{" "}
                        ({x.state === "draft" ? m.marksDraft : m.marksMissing})
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/admin/exams"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.examsLink}
          </Link>
        </section>
      ) : null}

      <section className="flex flex-col gap-6">
        <h2 className="text-xl font-semibold">{m.chartsHeading}</h2>
        <div className="grid gap-6 lg:grid-cols-2">
          {attendanceTrend ? (
            <ColumnChart
              title={m.chartAttendance}
              valueHeading={m.percent}
              max={100}
              rows={attendanceTrend.map((d) => ({
                label: d.day.slice(5),
                value: d.percent,
                display: d.percent === null ? m.noData : `${d.percent}%`,
              }))}
            />
          ) : null}
          {daily ? (
            <ColumnChart
              title={m.chartCollectionsDaily}
              valueHeading={m.amount}
              rows={daily.rows.map((r) => ({
                label: r.key.slice(5),
                value: r.totalPaise,
                display: formatPaise(r.totalPaise),
              }))}
            />
          ) : null}
          {monthly ? (
            <ColumnChart
              title={m.chartCollectionsMonthly}
              valueHeading={m.amount}
              rows={monthly.rows.map((r) => ({
                label: r.key,
                value: r.totalPaise,
                display: formatPaise(r.totalPaise),
              }))}
            />
          ) : null}
          {enrollments ? (
            <ColumnChart
              title={m.chartEnrollments}
              valueHeading={m.count}
              rows={enrollments.map((r) => ({
                label: r.month,
                value: r.count,
                display: String(r.count),
              }))}
            />
          ) : null}
          {owed ? (
            <BarList
              title={m.chartOutstanding}
              valueHeading={m.amount}
              rows={owed.rows.map((r) => ({
                label: `${r.branchName} · ${r.programName}`,
                value: r.outstandingPaise,
                display: formatPaise(r.outstandingPaise),
              }))}
            />
          ) : null}
          {strength ? (
            <BarList
              title={m.chartStrength}
              valueHeading={m.count}
              rows={strength.map((r) => ({
                label: `${r.branchName} · ${r.programName}`,
                value: r.active,
                display: String(r.active),
              }))}
            />
          ) : null}
          {funnel ? (
            <BarList
              title={m.chartFunnel}
              valueHeading={m.count}
              rows={[
                [m.funnelEnquiries, funnel.enquiries],
                [m.funnelApplications, funnel.applications],
                [m.funnelApproved, funnel.approved],
                [m.funnelEnrolled, funnel.enrolled],
              ].map(([label, value]) => ({
                label: String(label),
                value: Number(value),
                display: String(value),
              }))}
            />
          ) : null}
        </div>
      </section>
    </div>
  );
}
