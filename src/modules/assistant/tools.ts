import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { AssistantToolName } from "@/lib/db/schema/assistant";
import {
  AttendanceGroupUnavailableError,
  attendanceOnDay,
  shiftDay,
} from "@/modules/attendance";
import { getExamAnalysis } from "@/modules/examinations/analysis";
import { formatPaise } from "@/modules/finance/money";
import { dailyCollections, overdueAccounts } from "@/modules/finance/reports";
import {
  AccessDeniedError,
  can,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday, listLeave } from "@/modules/staff";
import { listApprovals, listTasks } from "@/modules/tasks-approvals";
import type { ToolChoice } from "./choice";
import { findGroupsByName, type NamedGroup } from "./groups";
import type { AnswerLanguage } from "./prompt";
import { fill, textFor, type AnswerText } from "./text";

/**
 * Runs the ONE tool the model chose (Phase 48, ADR-0056) with the asking member's own access context: every number
 * comes from an existing service, which checks permissions and branches as it always does. A refusal from a service
 * becomes a refused answer, never a partial one. Actions are only proposed here; the person confirms them on the
 * existing screens' forms, which check everything again.
 */
export type AssistantLink = { href: string; label: string };
export type AssistantProposal =
  | {
      kind: "absenceAlert";
      sessionId: string;
      groupLabel: string;
      day: string;
      absent: number;
    }
  | { kind: "task"; title: string; dueOn: string | null };

export type AssistantAnswer = {
  status: "answer" | "refused" | "unknown" | "error";
  language: AnswerLanguage;
  tool: AssistantToolName | null;
  title: string | null;
  lines: string[];
  rows: string[];
  link: AssistantLink | null;
  proposal: AssistantProposal | null;
};

const ROW_LIMIT = 10;

export function plainAnswer(
  language: AnswerLanguage,
  status: AssistantAnswer["status"],
  line: string,
  tool: AssistantToolName | null = null,
): AssistantAnswer {
  return {
    status,
    language,
    tool,
    title: null,
    lines: [line],
    rows: [],
    link: null,
    proposal: null,
  };
}

const link = (
  t: AnswerText,
  href: string,
  screen: keyof AnswerText["screens"],
) => ({
  href,
  label: fill(t.open, { screen: t.screens[screen] }),
});

class Refusal extends Error {
  constructor(readonly line: string) {
    super("refused");
  }
}

function resolveDay(today: string, day: string | undefined, t: AnswerText) {
  const resolved =
    !day || day === "today"
      ? today
      : day === "yesterday"
        ? shiftDay(today, -1)
        : day;
  if (resolved > today) throw new Refusal(t.futureDay);
  return resolved;
}

async function oneGroup(
  db: Database,
  context: AccessContext,
  name: string,
  today: string,
  t: AnswerText,
): Promise<NamedGroup> {
  const found = await findGroupsByName(db, context, name, today);
  if (found.length === 0) throw new Refusal(fill(t.groupNotFound, { name }));
  if (found.length > 1)
    throw new Refusal(
      fill(t.groupAmbiguous, {
        name,
        options: found.map((f) => f.label).join(", "),
      }),
    );
  return found[0]!;
}

function monthStartOf(day: string) {
  return `${day.slice(0, 7)}-01`;
}
function mondayOf(day: string) {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((w + 6) % 7));
}

export async function runTool(
  db: Database,
  context: AccessContext,
  choice: ToolChoice,
  language: AnswerLanguage,
): Promise<AssistantAnswer> {
  const t = textFor(language);
  const today = await institutionToday(db, context.tenantId);
  const base = {
    status: "answer" as const,
    language,
    tool: choice.tool,
    rows: [] as string[],
    proposal: null,
  };
  try {
    switch (choice.tool) {
      case "attendanceSummary": {
        const day = resolveDay(today, choice.args.day, t);
        const a = await attendanceOnDay(db, context, { day });
        return {
          ...base,
          title: fill(t.attendanceTitle, { day }),
          lines: [
            a.groups.length === 0
              ? fill(t.attendanceNone, { day })
              : fill(t.attendanceLine, {
                  ...a.totals,
                  registers: a.groups.length,
                }),
          ],
          rows: a.groups
            .slice(0, ROW_LIMIT)
            .map((g) => `${g.groupLabel}: ${g.present} / ${g.absent}`),
          link: link(
            t,
            `/admin/attendance?from=${day}&to=${day}`,
            "attendance",
          ),
        };
      }
      case "absentStudents": {
        const day = resolveDay(today, choice.args.day, t);
        const named = choice.args.group
          ? await oneGroup(db, context, choice.args.group, today, t)
          : null;
        const a = await attendanceOnDay(db, context, {
          day,
          group: named?.group,
        });
        const single = a.groups.length === 1 ? a.groups[0]! : null;
        return {
          ...base,
          title:
            fill(t.absentTitle, { day }) + (named ? ` · ${named.label}` : ""),
          lines: [
            a.absent.length === 0
              ? fill(t.absentNone, { day })
              : fill(t.absentLine, { count: a.totals.absent }),
          ],
          rows: a.absent
            .slice(0, ROW_LIMIT * 3)
            .map((s) => `${s.studentName} · ${s.groupLabel}`),
          link: single
            ? link(
                t,
                `/admin/attendance/sessions/${single.sessionId}`,
                "register",
              )
            : link(t, `/admin/attendance?from=${day}&to=${day}`, "attendance"),
        };
      }
      case "pendingFees": {
        const o = await overdueAccounts(db, context, {}, 1000);
        const total = o.rows.reduce((n, r) => n + r.overduePaise, 0);
        return {
          ...base,
          title: t.feesTitle,
          lines: [
            o.rows.length === 0
              ? t.feesNone
              : fill(t.feesLine, {
                  count: o.rows.length,
                  total: formatPaise(total),
                }),
          ],
          rows: o.rows.slice(0, ROW_LIMIT).map(
            (r) =>
              `${r.studentName} · ${fill(t.feesRow, {
                amount: formatPaise(r.overduePaise),
                since: r.oldestDueOn,
              })}`,
          ),
          link: link(t, "/admin/fees/reports", "fees"),
        };
      }
      case "collections": {
        const p = choice.args.period;
        const range =
          p === "today"
            ? { from: today, to: today }
            : p === "yesterday"
              ? { from: shiftDay(today, -1), to: shiftDay(today, -1) }
              : p === "this_week"
                ? { from: mondayOf(today), to: today }
                : p === "this_month"
                  ? { from: monthStartOf(today), to: today }
                  : {
                      from: monthStartOf(shiftDay(monthStartOf(today), -1)),
                      to: shiftDay(monthStartOf(today), -1),
                    };
        const c = await dailyCollections(db, context, range);
        return {
          ...base,
          title: fill(t.collectionsTitle, range),
          lines: [
            fill(t.collectionsLine, {
              total: formatPaise(c.total.totalPaise),
              count: c.total.count,
            }),
          ],
          link: link(
            t,
            `/admin/fees/reports?from=${range.from}&to=${range.to}`,
            "fees",
          ),
        };
      }
      case "examResults": {
        if (!can(context, "exams.read")) throw new AccessDeniedError();
        const exam = await latestPublishedExam(db, context, choice.args.exam);
        const analysis = exam
          ? await getExamAnalysis(db, context, exam.id)
          : null;
        if (!analysis || analysis.groups.length === 0)
          return {
            ...plainAnswer(language, "answer", t.examNone, choice.tool),
          };
        return {
          ...base,
          title: fill(t.examTitle, { exam: analysis.name }),
          lines: [],
          rows: analysis.groups.slice(0, ROW_LIMIT).map(
            (g) =>
              `${g.groupLabel} · ${fill(t.examRow, {
                students: g.studentCount,
                avg: g.summary.averagePercent ?? "—",
                pass: g.summary.passPercent ?? "—",
              })}`,
          ),
          link: link(
            t,
            `/admin/exams/analysis?exam=${analysis.examinationId}`,
            "exam",
          ),
        };
      }
      case "pendingApprovals": {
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
        return {
          ...base,
          title: t.approvalsTitle,
          lines: [
            r.length + l.length === 0
              ? t.approvalsNone
              : fill(t.approvalsLine, { requests: r.length, leave: l.length }),
          ],
          rows: [
            ...r
              .slice(0, ROW_LIMIT)
              .map(
                (x) =>
                  `${x.resourceName ?? x.resourceType} · ${x.requestedByName}`,
              ),
            ...l.slice(0, ROW_LIMIT).map((x) =>
              fill(t.leaveRow, {
                name: x.staffName,
                from: x.startsOn,
                to: x.endsOn,
              }),
            ),
          ],
          link:
            r.length || !leave
              ? link(t, "/admin/approvals", "approvals")
              : link(t, "/admin/leave", "leave"),
        };
      }
      case "overdueTasks": {
        const tasks = await listTasks(
          db,
          context,
          can(context, "tasks.manage") ? "all" : "mine",
        );
        const overdue = tasks.filter(
          (x) =>
            (x.status === "open" || x.status === "in_progress") &&
            x.dueOn !== null &&
            x.dueOn < today,
        );
        return {
          ...base,
          title: t.tasksTitle,
          lines: [
            overdue.length === 0
              ? t.tasksNone
              : fill(t.tasksLine, { count: overdue.length }),
          ],
          rows: overdue.slice(0, ROW_LIMIT).map(
            (x) =>
              `${x.title} · ${fill(t.taskRow, {
                assignee: x.assigneeName,
                due: x.dueOn!,
              })}`,
          ),
          link: link(t, "/admin/tasks", "tasks"),
        };
      }
      case "proposeAbsenceAlert": {
        if (!can(context, "attendance.notify")) throw new AccessDeniedError();
        const day = resolveDay(today, choice.args.day, t);
        const named = await oneGroup(db, context, choice.args.group, today, t);
        const a = await attendanceOnDay(db, context, {
          day,
          group: named.group,
        });
        const values = { group: named.label, day };
        const session = a.groups.find((g) => g.absent > 0) ?? null;
        if (a.groups.length === 0)
          return plainAnswer(
            language,
            "answer",
            fill(t.alertNoRegister, values),
            choice.tool,
          );
        if (!session)
          return plainAnswer(
            language,
            "answer",
            fill(t.alertNoAbsent, values),
            choice.tool,
          );
        return {
          ...base,
          title: fill(t.alertTitle, values),
          lines: [fill(t.alertLine, { count: session.absent })],
          rows: a.absent
            .filter((s) => s.sessionId === session.sessionId)
            .map((s) => s.studentName),
          link: link(
            t,
            `/admin/attendance/sessions/${session.sessionId}`,
            "register",
          ),
          proposal: {
            kind: "absenceAlert",
            sessionId: session.sessionId,
            groupLabel: named.label,
            day,
            absent: session.absent,
          },
        };
      }
      case "proposeTask": {
        if (!can(context, "tasks.manage")) throw new AccessDeniedError();
        return {
          ...base,
          title: t.taskProposalTitle,
          lines: [t.taskProposalLine],
          link: link(t, "/admin/tasks", "tasks"),
          proposal: {
            kind: "task",
            title: choice.args.title,
            dueOn: choice.args.dueOn ?? null,
          },
        };
      }
    }
  } catch (error) {
    if (error instanceof Refusal)
      return plainAnswer(language, "refused", error.line, choice.tool);
    if (
      error instanceof AccessDeniedError ||
      error instanceof AttendanceGroupUnavailableError
    )
      return plainAnswer(language, "refused", t.refused, choice.tool);
    throw error;
  }
}

/** The examination with the newest live publication in the person's branches, optionally by (part of) its name. */
async function latestPublishedExam(
  db: Database,
  context: AccessContext,
  name: string | undefined,
): Promise<{ id: string } | null> {
  const scope = context.branchScope;
  const branchFilter = hasAllBranches(context)
    ? sql``
    : scope.kind === "limited" && scope.branchIds.size > 0
      ? sql`and e.branch_id in (${sql.join(
          [...scope.branchIds].map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql`and false`;
  const pattern = name ? `%${name.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await db.execute<{ id: string }>(sql`
    select e.id from examinations e
    join result_publications p on p.tenant_id = e.tenant_id and p.examination_id = e.id
      and p.status in ('published', 'corrected')
    where e.tenant_id = ${context.tenantId} ${branchFilter}
      ${pattern ? sql`and e.name ilike ${pattern}` : sql``}
    group by e.id
    order by max(p.published_at) desc
    limit 1`);
  return rows.rows[0] ?? null;
}
