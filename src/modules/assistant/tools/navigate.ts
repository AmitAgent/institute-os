import { sql } from "drizzle-orm";
import { assistantBudgets } from "@/lib/db/schema/assistant";
import { eq } from "drizzle-orm";
import { listReviewQueue } from "@/modules/examinations/workflow";
import { listFeeAccountsForStudent } from "@/modules/finance/accounts";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import { getNotificationSettings } from "@/modules/notifications/settings";
import { remindersState } from "@/modules/notifications/reminders";
import { missingRegisters, resultsNow } from "@/modules/reporting";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";
import { timetableGroupKey } from "@/modules/timetable/timetable";
import {
  part,
  Refusal,
  table,
  type AssistantPart,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { ActionKey, CallOf, ReportKey, ToolCall } from "../choice";
import { readHelp } from "../help";
import type { GroupRef } from "../memory";
import {
  branchIn,
  nameScore,
  resolveExam,
  resolveGroup,
  resolveGuardian,
  resolveStaff,
  resolveStudent,
} from "../resolve";
import {
  screenByKey,
  screenHref,
  screenName,
  SCREENS,
  type HelpTopic,
  type Screen,
  type ScreenFilter,
} from "../screens";
import { fill } from "../text";
import { links, rangeOf, screenLink } from "./common";

// ------------------------------------------------------------------ openScreen

/** The nearest screen up the path that needs no record (for "open the student page" without a student). */
function parentList(screen: Screen): Screen | null {
  const parts = screen.path.split("/");
  while (parts.length > 2) {
    parts.pop();
    const path = parts.join("/");
    const found = SCREENS.find((s) => s.path === path);
    if (found) return found;
  }
  return null;
}

async function branchIdOf(env: ToolEnv, name: string): Promise<string> {
  const rows = await env.db.execute<{
    id: string;
    name: string;
    code: string;
  }>(sql`
    select id, name, code from branches where tenant_id = ${env.context.tenantId} and ${branchIn(env.context, sql`id`)}`);
  const found = rows.rows.filter(
    (b) =>
      nameScore(name, b.name) > 0 ||
      b.code.toLowerCase() === name.toLowerCase(),
  );
  if (found.length !== 1)
    throw new Refusal(fill(env.t.branchNotFound, { name }));
  return found[0]!.id;
}

/** Filters a screen reads, from what Sir said. */
async function filtersFor(
  env: ToolEnv,
  screen: Screen,
  args: { period?: string; branch?: string; group?: string; exam?: string },
): Promise<Partial<Record<ScreenFilter, string>>> {
  const f: Partial<Record<ScreenFilter, string>> = {};
  const has = (k: ScreenFilter) => screen.filters?.includes(k) ?? false;
  if (args.period) {
    const r = rangeOf(env, args.period);
    if (has("from")) {
      f.from = r.from;
      f.to = r.to;
    }
    if (has("period")) {
      const monthly =
        r.from.slice(0, 7) !== r.to.slice(0, 7) || r.from !== r.to;
      f.period = monthly ? "month" : "day";
      if (monthly) f.month = r.from.slice(0, 7);
      else f.day = r.from;
    } else {
      if (has("day")) f.day = r.to;
      if (has("month")) f.month = r.from.slice(0, 7);
    }
  }
  if (args.branch && has("branch"))
    f.branch = await branchIdOf(env, args.branch);
  if (args.group && (has("section") || has("batch"))) {
    const g = await resolveGroup(env, args.group);
    if ("sectionId" in g) f.section = g.sectionId;
    else f.batch = g.batchId;
  }
  if (args.exam && has("exam")) {
    const e = await resolveExam(env, args.exam);
    if (e) f.exam = e.id;
  }
  return f;
}

/** Fills a screen's `[param]` segments from what Sir said or what is on the screen. */
async function idsFor(
  env: ToolEnv,
  screen: Screen,
  args: {
    student?: string;
    guardian?: string;
    staff?: string;
    group?: string;
    exam?: string;
  },
): Promise<Record<string, string> | null> {
  const ids: Record<string, string> = {};
  for (const [param, kind] of Object.entries(screen.record ?? {})) {
    const fromScreen = (k: keyof NonNullable<ToolEnv["screen"]>["records"]) =>
      env.screen?.records[k];
    switch (kind) {
      case "student":
        if (!args.student && !fromScreen("student")) return null;
        ids[param] = (await resolveStudent(env, args.student ?? "current")).id;
        break;
      case "enrollment":
      case "feeAccount": {
        if (!args.student) return null;
        const s = await resolveStudent(env, args.student);
        if (kind === "enrollment") {
          const e = (
            await listEnrollmentsForStudent(env.db, env.context, s.id)
          ).find((x) => x.status === "active");
          if (!e) return null;
          ids[param] = e.id;
        } else {
          const accounts = [
            ...(
              await listFeeAccountsForStudent(env.db, env.context, s.id)
            ).values(),
          ];
          if (!accounts[0]) return null;
          ids[param] = accounts[0].id;
        }
        break;
      }
      case "guardian":
        if (!args.guardian) return null;
        ids[param] = (await resolveGuardian(env, args.guardian)).id;
        break;
      case "staff":
        if (!args.staff) return null;
        ids[param] = (await resolveStaff(env, args.staff)).id;
        break;
      case "batch":
      case "section": {
        if (!args.group) return null;
        const g = await resolveGroup(env, args.group);
        const id =
          kind === "batch"
            ? "batchId" in g
              ? g.batchId
              : null
            : "sectionId" in g
              ? g.sectionId
              : null;
        if (!id) return null;
        ids[param] = id;
        break;
      }
      case "exam": {
        if (!args.exam) return null;
        const e = await resolveExam(env, args.exam);
        if (!e) return null;
        ids[param] = e.id;
        break;
      }
      default:
        if (param === "groupKey" && args.group) {
          const g = await resolveGroup(env, args.group);
          ids[param] = timetableGroupKey(
            "batchId" in g
              ? { batchId: g.batchId }
              : { sectionId: g.sectionId },
          );
          break;
        }
        return null;
    }
  }
  return ids;
}

export async function openScreen(
  env: ToolEnv,
  call: CallOf<"openScreen">,
): Promise<AssistantPart> {
  const { t } = env;
  const wanted =
    call.args.screen === "current"
      ? env.screen?.screen
      : screenByKey(call.args.screen);
  if (!wanted) throw new Refusal(t.screenUnknown);
  let screen = wanted;
  let ids = await idsFor(env, screen, call.args);
  if (!ids) {
    const up = parentList(screen);
    if (!up)
      throw new Refusal(
        fill(t.screenNeedsRecord, { screen: screenName(screen, env.language) }),
      );
    screen = up;
    ids = {};
  }
  if (!can(env.context, screen.permission))
    throw new Refusal(
      fill(t.screenRefused, { screen: screenName(screen, env.language) }),
    );
  const href = screenHref(
    screen,
    ids,
    await filtersFor(env, screen, call.args),
  );
  if (!href) throw new Refusal(t.screenUnknown);
  const name = screenName(screen, env.language);
  return part(call.tool, {
    title: name,
    lines: [
      screen === wanted
        ? fill(t.openingLine, { screen: name })
        : fill(t.openingParent, { screen: name }),
    ],
    go: { href, label: t.go, auto: env.settings.openDirectly },
  });
}

// ------------------------------------------------------------------ explain

export async function explainFeature(
  env: ToolEnv,
  call: CallOf<"explainFeature">,
): Promise<AssistantPart> {
  const { t } = env;
  const fromScreen =
    call.args.screen === "current" || (!call.args.topic && !call.args.screen)
      ? env.screen?.screen
      : call.args.screen
        ? screenByKey(call.args.screen)
        : null;
  const topic: HelpTopic | undefined = call.args.topic ?? fromScreen?.help;
  if (!topic) throw new Refusal(t.explainWhich);
  const article = readHelp(topic, env.language);
  if (!article) throw new Refusal(t.explainMissing);
  return part(call.tool, {
    title: article.title,
    sections: article.sections,
    more: links(...article.links.map((key) => screenLink(env, key))),
  });
}

// ------------------------------------------------------------------ suggest settings

function localHour(timeZone: string): number {
  const h = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    timeZone,
  }).format(new Date());
  return Number(h) % 24;
}

export async function suggestSettings(
  env: ToolEnv,
  call: CallOf<"suggestSettings">,
): Promise<AssistantPart> {
  const { t, db, context } = env;
  const tenant = context.tenantId;
  const todo: Cell[][] = [];
  const done: Cell[][] = [];
  const item = (
    ok: boolean,
    line: string,
    key: string,
    filters: Partial<Record<ScreenFilter, string>> = {},
  ) => {
    const link = screenLink(env, key, {}, filters);
    (ok ? done : todo).push([
      link ? { text: line, href: link.href } : line,
      ok ? t.checkOk : t.checkTodo,
    ]);
  };
  if (can(context, "assistant.manage")) {
    const [b] = await db
      .select({ limit: assistantBudgets.monthlyLimitMicroUsd })
      .from(assistantBudgets)
      .where(eq(assistantBudgets.tenantId, tenant));
    item(!!b && b.limit > 0, t.check.assistantBudget, "assistant");
  }
  if (can(context, "messages.read")) {
    const s = await getNotificationSettings(db, context);
    const templates = await db.execute<{ event: string; channel: string }>(sql`
      select event, channel from message_templates where tenant_id = ${tenant} and active`);
    const have = new Set(templates.rows.map((r) => `${r.event}:${r.channel}`));
    const missing = Object.entries(s.switches).flatMap(([event, channels]) =>
      Object.entries(channels)
        .filter(
          ([channel, on]) =>
            on && channel === "whatsapp" && !have.has(`${event}:${channel}`),
        )
        .map(() => event),
    );
    item(
      missing.length === 0,
      missing.length
        ? fill(t.check.templatesMissing, { events: missing.join(", ") })
        : t.check.templatesOk,
      "messages-settings",
    );
    item(s.saved, t.check.quietHours, "messages-settings");
    item(s.absenceMode !== "off", t.check.absenceOff, "messages-settings");
    const r = await remindersState(db, tenant);
    item(
      !!r.approvedAt && r.channelsOn.length > 0,
      t.check.reminders,
      "messages-settings",
    );
  }
  if (can(context, "attendance.review")) {
    const tz = await db.execute<{ tz: string }>(
      sql`select coalesce((select timezone from tenant_settings where tenant_id = ${tenant}), 'UTC') as tz`,
    );
    if (localHour(tz.rows[0]!.tz) >= 11) {
      const missing =
        (await missingRegisters(db, context, env.today, {
          branchId: null,
          programId: null,
        })) ?? [];
      item(
        missing.length === 0,
        fill(t.check.registers, { count: missing.length }),
        "command-centre",
      );
    }
  }
  if (can(context, "exams.approve") || can(context, "exams.publish")) {
    const queue = await listReviewQueue(db, context);
    item(
      queue.length === 0,
      fill(t.check.marksWaiting, { count: queue.length }),
      "exams",
    );
  }
  if (can(context, "reports.view")) {
    const r = await resultsNow(db, context, env.today, {
      branchId: null,
      programId: null,
    });
    if (r?.awaitingPublication !== null && r?.awaitingPublication !== undefined)
      item(
        r.awaitingPublication === 0,
        fill(t.check.resultsReady, { count: r.awaitingPublication }),
        "result-publishing",
      );
  }
  if (can(context, "carryon.read")) {
    // Counts only, read straight from CarryON's tables: the assistant does not import CarryON code (ADR-0036).
    const yt = await db.execute<{ n: string }>(sql`
      select count(*)::text as n from youtube_channels where tenant_id = ${tenant} and status = 'connected'`);
    item(Number(yt.rows[0]?.n ?? 0) > 0, t.check.youtube, "youtube-channel");
    const live = await db.execute<{ n: string }>(sql`
      select count(*)::text as n from carryon_live_broadcasts where tenant_id = ${tenant} and state = 'scheduled'
        and scheduled_start_at between now() and now() + interval '7 days'`);
    item(Number(live.rows[0]?.n ?? 0) > 0, t.check.liveClass, "live-classes");
  }
  if (can(context, "assistant.manage"))
    todo.push([t.check.backups, t.checkManual]);
  return part(call.tool, {
    title: t.suggestTitle,
    lines: [
      todo.length ? fill(t.suggestLine, { count: todo.length }) : t.suggestNone,
    ],
    table: table([t.col.what, t.col.status], [...todo, ...done]),
    facts: { toDo: todo.length },
  });
}

// ------------------------------------------------------------------ what can you do

export async function whatCanYouDo(
  env: ToolEnv,
  call: CallOf<"whatCanYouDo">,
): Promise<AssistantPart> {
  const { t } = env;
  const sections = t.capabilities
    .filter((c) => c.needs.some((p) => can(env.context, p as PermissionKey)))
    .map((c) => ({ heading: c.heading, lines: c.examples }));
  const here = env.screen?.screen;
  return part(call.tool, {
    title: t.capabilitiesTitle,
    lines: here
      ? [fill(t.capabilitiesHere, { screen: screenName(here, env.language) })]
      : [],
    sections,
  });
}

// ------------------------------------------------------------------ reports

/** Report key → the screen it is on, its export, and the tool whose short answer is shown in the panel. */
const REPORTS: Record<
  ReportKey,
  {
    screen: string;
    csv?: (r: { from: string; to: string }) => string;
    short: ToolCall["tool"] | null;
  }
> = {
  ownerDaily: {
    screen: "owner-reports",
    csv: (r) => `/admin/reports/export?period=day&day=${r.to}`,
    short: "todaySummary",
  },
  ownerMonthly: {
    screen: "owner-reports",
    csv: (r) =>
      `/admin/reports/export?period=month&month=${r.from.slice(0, 7)}`,
    short: "monthSummary",
  },
  collections: { screen: "fee-reports", short: "collectionsByMethod" },
  outstanding: { screen: "fee-reports", short: "outstandingByBranchProgram" },
  defaulters: { screen: "fee-reports", short: "feeDefaulters" },
  expenses: {
    screen: "expenses",
    csv: (r) => `/admin/fees/export?report=expenses&from=${r.from}&to=${r.to}`,
    short: "expenses",
  },
  cashbook: {
    screen: "cashbook",
    csv: (r) => `/admin/fees/export?report=cashbook&from=${r.from}&to=${r.to}`,
    short: "moneyInOut",
  },
  attendance: { screen: "owner-reports", short: "attendanceSummary" },
  admissionsFunnel: { screen: "command-centre", short: "admissionsFunnel" },
  resultsAnalysis: { screen: "exam-analysis", short: "examResults" },
  staffAttendance: { screen: "staff-attendance", short: "staffToday" },
  leave: { screen: "leave", short: "pendingApprovals" },
  onlinePayments: { screen: "online-payments", short: "onlinePayments" },
  messageDelivery: { screen: "message-history", short: "messageFailures" },
};

export const REPORT_EXPORT_PERMISSION: Partial<
  Record<ReportKey, PermissionKey>
> = {
  ownerDaily: "reports.export",
  ownerMonthly: "reports.export",
  expenses: "fees.export",
  cashbook: "fees.export",
};

/** The short-answer call for a report, from the report's own arguments. */
export function shortCallFor(
  call: CallOf<"runReport">,
  range: { from: string; to: string },
): ToolCall | null {
  const r = REPORTS[call.args.report];
  const period = call.args.period;
  switch (r.short) {
    case "todaySummary":
      return { tool: "todaySummary", args: {} };
    case "monthSummary":
      return { tool: "monthSummary", args: { period: range.from.slice(0, 7) } };
    case "collectionsByMethod":
    case "expenses":
    case "moneyInOut":
    case "onlinePayments":
    case "admissionsFunnel":
      return {
        tool: r.short,
        args: {
          period: period === "previous" ? range.from.slice(0, 7) : period,
        },
      } as ToolCall;
    case "outstandingByBranchProgram":
    case "pendingApprovals":
    case "messageFailures":
      return { tool: r.short, args: {} } as ToolCall;
    case "feeDefaulters":
      return {
        tool: "feeDefaulters",
        args: { group: call.args.group, branch: call.args.branch, limit: 10 },
      };
    case "attendanceSummary":
      return { tool: "attendanceSummary", args: { day: range.to } };
    case "staffToday":
      return { tool: "staffToday", args: { day: range.to } };
    case "examResults":
      return { tool: "examResults", args: { exam: call.args.exam } };
    default:
      return null;
  }
}

export async function runReport(
  env: ToolEnv,
  call: CallOf<"runReport">,
  shortAnswer: (c: ToolCall) => Promise<AssistantPart>,
): Promise<AssistantPart> {
  const { t } = env;
  const r = REPORTS[call.args.report];
  const screen = screenByKey(r.screen)!;
  if (!can(env.context, screen.permission))
    throw new Refusal(
      fill(t.screenRefused, { screen: screenName(screen, env.language) }),
    );
  const fallback =
    call.args.report === "ownerDaily" || call.args.report === "staffAttendance"
      ? "today"
      : "this_month";
  const range = rangeOf(env, call.args.period, fallback);
  const args = {
    ...call.args,
    period:
      call.args.report === "ownerMonthly"
        ? range.from.slice(0, 7)
        : range.from === range.to
          ? range.from
          : (call.args.period ?? fallback),
  };
  const href = screenHref(screen, {}, await filtersFor(env, screen, args))!;
  const shortCall = shortCallFor(call, range);
  const short = shortCall ? await shortAnswer(shortCall) : null;
  const exportPermission = REPORT_EXPORT_PERMISSION[call.args.report];
  const csv =
    r.csv && exportPermission && can(env.context, exportPermission)
      ? { href: r.csv(range), label: t.downloadCsv }
      : null;
  const title = t.reports[call.args.report];
  const base = short && short.status === "answer" ? short : part(call.tool, {});
  return {
    ...base,
    tool: call.tool,
    title: short?.title ? `${title} · ${short.title}` : title,
    lines:
      short?.status === "answer"
        ? short.lines
        : [fill(t.reportOpenLine, { report: title })],
    table:
      short?.status === "answer" && short.table
        ? { ...short.table, rows: short.table.rows.slice(0, 10) }
        : null,
    source: {
      href,
      label: fill(t.open, { screen: screenName(screen, env.language) }),
    },
    more: links(csv, ...(short?.more ?? [])),
    go: { href, label: t.go, auto: env.settings.openDirectly },
  };
}

// ------------------------------------------------------------------ prepare an action

/** Actions that touch money, results or messages to parents: never opened straight away. */
const ALWAYS_CONFIRM: ReadonlySet<ActionKey> = new Set([
  "recordPayment",
  "feeReminder",
  "publishResults",
  "absenceMessage",
  "noticeDraft",
  "replyRequest",
]);

const ACTION_PERMISSION: Record<ActionKey, PermissionKey> = {
  liveClass: "carryon.manage",
  task: "tasks.manage",
  enquiryFollowup: "admissions.manage",
  noticeDraft: "notices.manage",
  replyRequest: "complaints.manage",
  absenceMessage: "attendance.notify",
  feeReminder: "fees.read",
  recordPayment: "fees.collect",
  leave: "leave.request",
  substitute: "leave.decide",
  addToBatch: "enrollments.manage",
  timetableSlot: "timetable.manage",
  createExam: "exams.manage",
  publishResults: "exams.publish",
};

const q = (values: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(values))
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

async function enquiryOf(env: ToolEnv, said: string) {
  const rows = await env.db.execute<{
    id: string;
    child_name: string;
    guardian_name: string;
  }>(sql`
    select id, child_name, guardian_name from admission_enquiries
    where tenant_id = ${env.context.tenantId} and status in ('new', 'contacted')
      and (branch_id is null or ${branchIn(env.context, sql`branch_id`)})
    order by created_at desc limit 1000`);
  const found = rows.rows.filter(
    (r) =>
      nameScore(said, r.child_name) > 0 || nameScore(said, r.guardian_name) > 0,
  );
  if (found.length === 0)
    throw new Refusal(fill(env.t.enquiryNotFound, { name: said }));
  if (found.length > 1)
    throw new Refusal(
      fill(env.t.enquiryMany, {
        name: said,
        options: found
          .slice(0, 5)
          .map((f) => `${f.child_name} (${f.guardian_name})`)
          .join(", "),
      }),
    );
  return found[0]!;
}

async function openRequestOf(env: ToolEnv, guardianId: string) {
  const rows = await env.db.execute<{ id: string }>(sql`
    select id from family_requests where tenant_id = ${env.context.tenantId} and guardian_id = ${guardianId}::uuid
      and status in ('open', 'in_progress') and (branch_id is null or ${branchIn(env.context, sql`branch_id`)})
    order by due_at limit 1`);
  return rows.rows[0]?.id ?? null;
}

const groupKeyOf = (g: GroupRef) =>
  timetableGroupKey(
    "batchId" in g ? { batchId: g.batchId } : { sectionId: g.sectionId },
  );

export async function prepareAction(
  env: ToolEnv,
  call: CallOf<"prepareAction">,
  proposeAbsence: (c: CallOf<"proposeAbsenceAlert">) => Promise<AssistantPart>,
): Promise<AssistantPart> {
  const { t, context } = env;
  const a = call.args;
  if (!can(context, ACTION_PERMISSION[a.action])) throw new AccessDeniedError();
  const missing: string[] = [];
  const need = (value: unknown, label: string) => {
    if (value === undefined || value === null || value === "")
      missing.push(label);
  };
  const f = t.fields;
  const dateValue =
    a.date === "today"
      ? env.today
      : a.date === "yesterday"
        ? undefined
        : a.date;
  let href: string | null = null;
  let lines: string[] = [];
  switch (a.action) {
    case "liveClass": {
      const group = a.group ? await resolveGroup(env, a.group) : null;
      need(a.title ?? a.subject, f.topic);
      need(dateValue, f.date);
      need(a.time, f.time);
      if (dateValue && dateValue < env.today) throw new Refusal(t.pastDate);
      href = `/admin/carryon/content${q({
        type: "live",
        topic: a.title ?? a.subject,
        class: group?.label,
        subject: a.subject,
        when: dateValue && a.time ? `${dateValue}T${a.time}` : undefined,
      })}`;
      lines = [t.prepare.liveClass];
      break;
    }
    case "task":
      need(a.title, f.title);
      if (a.title)
        return part(call.tool, {
          title: t.taskProposalTitle,
          lines: [t.taskProposalLine],
          proposal: { kind: "task", title: a.title, dueOn: dateValue ?? null },
        });
      href = "/admin/tasks";
      break;
    case "enquiryFollowup": {
      const who = a.student ?? a.guardian;
      need(who, f.enquiry);
      need(dateValue, f.date);
      if (who) {
        const e = await enquiryOf(env, who);
        href = `/admin/admissions/${e.id}${q({ followup: dateValue, note: a.text })}`;
      } else href = "/admin/admissions";
      lines = [t.prepare.enquiryFollowup];
      break;
    }
    case "noticeDraft":
      need(a.title, f.title);
      need(a.text, f.text);
      missing.push(f.audience);
      href = `/admin/notices/new${q({ title: a.title, body: a.text })}`;
      lines = [t.prepare.noticeDraft];
      break;
    case "replyRequest": {
      const g = a.guardian
        ? await resolveGuardian(env, a.guardian)
        : a.student
          ? await guardianOfStudent(env, a.student)
          : null;
      need(g, f.family);
      need(a.text, f.text);
      const id = g ? await openRequestOf(env, g.id) : null;
      if (g && !id) throw new Refusal(fill(t.noOpenRequest, { name: g.label }));
      href = id
        ? `/admin/requests/${id}${q({ reply: a.text })}`
        : "/admin/requests";
      lines = [t.prepare.replyRequest];
      break;
    }
    case "absenceMessage": {
      if (!a.group) {
        need(a.group, f.group);
        href = "/admin/attendance";
        break;
      }
      return proposeAbsence({
        tool: "proposeAbsenceAlert",
        args: { group: a.group, day: a.date },
      });
    }
    case "feeReminder":
    case "recordPayment": {
      need(a.student, f.student);
      if (a.action === "recordPayment") {
        need(a.amount, f.amount);
        missing.push(f.method);
      }
      if (a.student) {
        const s = await resolveStudent(env, a.student);
        const accounts = [
          ...(await listFeeAccountsForStudent(env.db, context, s.id)).values(),
        ];
        if (!accounts[0])
          throw new Refusal(fill(t.noFeeAccount, { name: s.label }));
        if (accounts.length > 1) lines.push(t.severalAccounts);
        href = `/admin/fees/accounts/${accounts[0].id}${q({ amount: a.action === "recordPayment" ? a.amount : undefined })}`;
      } else href = "/admin/fees/payments";
      lines.unshift(
        a.action === "recordPayment"
          ? t.prepare.recordPayment
          : t.prepare.feeReminder,
      );
      break;
    }
    case "leave": {
      const staff = a.staff ? await resolveStaff(env, a.staff) : null;
      need(dateValue, f.date);
      href = `/admin/leave${q({ staff: staff?.id, from: dateValue, to: dateValue })}`;
      missing.push(f.leaveType);
      lines = [t.prepare.leave];
      break;
    }
    case "substitute": {
      need(a.staff, f.absentTeacher);
      const day = dateValue ?? env.today;
      if (a.staff) {
        const staff = await resolveStaff(env, a.staff);
        const rows = await env.db.execute<{ id: string }>(sql`
          select id from leave_requests where tenant_id = ${context.tenantId} and staff_id = ${staff.id}::uuid
            and status = 'approved' and ${day}::date between starts_on and ends_on limit 1`);
        const leaveId = rows.rows[0]?.id;
        if (!leaveId)
          throw new Refusal(
            fill(t.noApprovedLeave, { name: staff.label, day }),
          );
        href = `/admin/leave/${leaveId}`;
      } else href = "/admin/leave";
      missing.push(f.substitute);
      lines = [t.prepare.substitute];
      break;
    }
    case "addToBatch": {
      need(a.student, f.student);
      need(a.group, f.group);
      const s = a.student ? await resolveStudent(env, a.student) : null;
      const g = a.group ? await resolveGroup(env, a.group) : null;
      href = s
        ? `/admin/students/${s.id}${q({ batch: g && "batchId" in g ? g.batchId : undefined })}`
        : "/admin/students";
      lines = [t.prepare.addToBatch];
      break;
    }
    case "timetableSlot": {
      need(a.group, f.group);
      need(dateValue, f.day);
      need(a.time, f.time);
      const g = a.group ? await resolveGroup(env, a.group) : null;
      const weekday = dateValue
        ? new Date(`${dateValue}T00:00:00Z`).getUTCDay() || 7
        : undefined;
      href = g
        ? `/admin/timetable/${encodeURIComponent(groupKeyOf(g))}${q({ weekday, start: a.time, subject: a.subject })}`
        : "/admin/timetable";
      missing.push(f.teacherRoom);
      lines = [t.prepare.timetableSlot];
      break;
    }
    case "createExam":
      need(a.title, f.title);
      need(dateValue, f.date);
      href = `/admin/exams/new${q({ name: a.title, starts: dateValue })}`;
      missing.push(f.papers);
      lines = [t.prepare.createExam];
      break;
    case "publishResults": {
      need(a.exam, f.exam);
      const e = a.exam ? await resolveExam(env, a.exam) : null;
      href = e ? `/admin/exams/${e.id}/results` : "/admin/exams";
      lines = [t.prepare.publishResults];
      break;
    }
  }
  const auto =
    env.settings.openDirectly &&
    !ALWAYS_CONFIRM.has(a.action) &&
    missing.length === 0;
  return part(call.tool, {
    title: t.actions[a.action],
    lines: [...lines, t.prepareConfirm],
    missing,
    go: href ? { href, label: t.openForm, auto } : null,
  });
}

async function guardianOfStudent(env: ToolEnv, said: string) {
  const s = await resolveStudent(env, said);
  const rows = await env.db.execute<{ id: string; full_name: string }>(sql`
    select g.id, g.full_name from student_guardians l join guardians g on g.tenant_id = l.tenant_id and g.id = l.guardian_id
    where l.tenant_id = ${env.context.tenantId} and l.student_id = ${s.id}::uuid and l.access_status = 'active'
      and exists (select 1 from family_requests r where r.tenant_id = g.tenant_id and r.guardian_id = g.id and r.status in ('open', 'in_progress'))
    limit 2`);
  if (!rows.rows[0])
    throw new Refusal(fill(env.t.noOpenRequest, { name: s.label }));
  return { id: rows.rows[0].id, label: rows.rows[0].full_name };
}

export type { AccessContext };
