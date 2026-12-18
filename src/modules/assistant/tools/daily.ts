import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import { attendanceOnDay } from "@/modules/attendance";
import { part, table, type AssistantPart, type ToolEnv } from "../answer";
import type { CallOf } from "../choice";
import { resolveGroup } from "../resolve";
import { fill } from "../text";
import { dayOf, screenLink } from "./common";

/** Phase 48 tools (ADR-0056), unchanged in what they answer; now in the Phase 52 part format. */
const asGroup = (g: { sectionId: string } | { batchId: string }) =>
  "sectionId" in g ? { sectionId: g.sectionId } : { batchId: g.batchId };

export async function attendanceSummary(
  env: ToolEnv,
  call: CallOf<"attendanceSummary">,
): Promise<AssistantPart> {
  const { t } = env;
  const day = dayOf(env, call.args.day);
  const a = await attendanceOnDay(env.db, env.context, { day });
  return part(call.tool, {
    title: fill(t.attendanceTitle, { day }),
    lines: [
      a.groups.length === 0
        ? fill(t.attendanceNone, { day })
        : fill(t.attendanceLine, { ...a.totals, registers: a.groups.length }),
    ],
    table: table(
      [t.col.group, t.col.present, t.col.absent],
      a.groups.map((g) => [g.groupLabel, String(g.present), String(g.absent)]),
      a.groups.length,
    ),
    source: screenLink(env, "attendance", {}, { from: day, to: day }),
    facts: { ...a.totals, registers: a.groups.length },
  });
}

export async function absentStudents(
  env: ToolEnv,
  call: CallOf<"absentStudents">,
): Promise<AssistantPart> {
  const { t } = env;
  const day = dayOf(env, call.args.day);
  const named = call.args.group
    ? await resolveGroup(env, call.args.group)
    : null;
  const a = await attendanceOnDay(env.db, env.context, {
    day,
    group: named ? asGroup(named) : undefined,
  });
  const single = a.groups.length === 1 ? a.groups[0]! : null;
  return part(call.tool, {
    title: fill(t.absentTitle, { day }) + (named ? ` · ${named.label}` : ""),
    lines: [
      a.absent.length === 0
        ? fill(t.absentNone, { day })
        : fill(t.absentLine, { count: a.totals.absent }),
    ],
    table: table(
      [t.col.student, t.col.group],
      a.absent.map((s) => [s.studentName, s.groupLabel]),
      a.absent.length,
    ),
    source: single
      ? {
          href: `/admin/attendance/sessions/${single.sessionId}`,
          label: fill(t.open, { screen: t.screens.register }),
        }
      : screenLink(env, "attendance", {}, { from: day, to: day }),
    facts: { absent: a.totals.absent },
  });
}

export async function proposeAbsenceAlert(
  env: ToolEnv,
  call: CallOf<"proposeAbsenceAlert">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "attendance.notify")) throw new AccessDeniedError();
  const day = dayOf(env, call.args.day);
  const named = await resolveGroup(env, call.args.group);
  const a = await attendanceOnDay(env.db, env.context, {
    day,
    group: asGroup(named),
  });
  const values = { group: named.label, day };
  const session = a.groups.find((g) => g.absent > 0) ?? null;
  if (a.groups.length === 0)
    return part(call.tool, { lines: [fill(t.alertNoRegister, values)] });
  if (!session)
    return part(call.tool, { lines: [fill(t.alertNoAbsent, values)] });
  return part(call.tool, {
    title: fill(t.alertTitle, values),
    lines: [fill(t.alertLine, { count: session.absent })],
    table: table(
      [t.col.student],
      a.absent
        .filter((s) => s.sessionId === session.sessionId)
        .map((s) => [s.studentName]),
    ),
    source: {
      href: `/admin/attendance/sessions/${session.sessionId}`,
      label: fill(t.open, { screen: t.screens.register }),
    },
    proposal: {
      kind: "absenceAlert",
      sessionId: session.sessionId,
      groupLabel: named.label,
      day,
      absent: session.absent,
    },
  });
}

export async function proposeTask(
  env: ToolEnv,
  call: CallOf<"proposeTask">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "tasks.manage")) throw new AccessDeniedError();
  return part(call.tool, {
    title: t.taskProposalTitle,
    lines: [t.taskProposalLine],
    source: screenLink(env, "tasks"),
    proposal: {
      kind: "task",
      title: call.args.title,
      dueOn: call.args.dueOn ?? null,
    },
  });
}
