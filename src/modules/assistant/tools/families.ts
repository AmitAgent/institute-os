import { listNotices } from "@/modules/communications/notices";
import { familyHistory as historyOf } from "@/modules/family-desk/history";
import { listFamilyRequests } from "@/modules/family-desk/requests";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  listDeliveryHistory,
  listFailedJobs,
} from "@/modules/notifications/history";
import { listLinksForStudent } from "@/modules/students/links";
import {
  part,
  PickNeeded,
  table,
  type AssistantPart,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { resolveGuardian, resolveStudent } from "../resolve";
import { fill } from "../text";
import { dateOf, links, screenLink } from "./common";

export async function openRequests(
  env: ToolEnv,
  call: CallOf<"openRequests">,
): Promise<AssistantPart> {
  const { t } = env;
  const all = await listFamilyRequests(env.db, env.context, {});
  const open = all
    .filter(
      (r) =>
        (r.status === "open" || r.status === "in_progress") &&
        (!call.args.kind || r.kind === call.args.kind),
    )
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        a.dueAt.getTime() - b.dueAt.getTime(),
    );
  const overdue = open.filter((r) => r.overdue).length;
  return part(call.tool, {
    title: call.args.kind ? t.requestKinds[call.args.kind] : t.requestsTitle,
    lines: [
      open.length
        ? fill(t.requestsLine, { count: open.length, overdue })
        : t.requestsNone,
    ],
    table: table(
      [t.col.subject, t.col.family, t.col.kind, t.col.due],
      open.map((r) => [
        { text: r.subject, href: `/admin/requests/${r.id}` },
        [r.guardianName, r.studentName].filter(Boolean).join(" · "),
        t.requestKinds[r.kind],
        r.overdue ? `${dateOf(r.dueAt)} · ${t.overdue}` : dateOf(r.dueAt),
      ]),
      open.length,
    ),
    source: screenLink(env, "requests"),
    facts: { openRequests: open.length, overdueRequests: overdue },
  });
}

export async function familyHistory(
  env: ToolEnv,
  call: CallOf<"familyHistory">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "guardians.read")) throw new AccessDeniedError();
  let guardianId: string;
  if (call.args.guardian)
    guardianId = (await resolveGuardian(env, call.args.guardian)).id;
  else {
    const student = await resolveStudent(env, call.args.student ?? "previous");
    const guardians = (
      await listLinksForStudent(env.db, env.context, student.id)
    ).filter((l) => l.accessStatus === "active");
    if (guardians.length === 0)
      return part(call.tool, { lines: [t.noGuardians] });
    if (guardians.length > 1)
      throw new PickNeeded(
        fill(t.pickOne, { name: student.label }),
        guardians.map((g) => ({
          kind: "guardian",
          id: g.guardianId,
          label: g.guardianName,
        })),
      );
    guardianId = guardians[0]!.guardianId;
    env.slots.guardian = { id: guardianId, label: guardians[0]!.guardianName };
  }
  const h = await historyOf(env.db, env.context, guardianId);
  if (!h) throw new AccessDeniedError();
  const rows = [
    ...(h.requests ?? []).map((r) => ({
      when: r.createdAt,
      cells: [
        dateOf(r.createdAt),
        t.requestKinds[r.kind],
        { text: r.subject, href: `/admin/requests/${r.id}` },
        t.requestStatus[r.status],
      ],
    })),
    ...(h.deliveries ?? []).map((d) => ({
      when: d.createdAt,
      cells: [
        dateOf(d.createdAt),
        t.message,
        `${d.event} · ${d.channel}`,
        d.errorCode ? `${d.status} (${d.errorCode})` : d.status,
      ],
    })),
  ].sort((a, b) => b.when.getTime() - a.when.getTime());
  return part(call.tool, {
    title: fill(t.familyTitle, { name: h.guardianName }),
    lines: [
      fill(t.familyLine, {
        children: h.children.map((c) => c.name).join(", ") || "—",
      }),
    ],
    table: table(
      [t.col.date, t.col.kind, t.col.what, t.col.status],
      rows.map((r) => r.cells),
      rows.length,
    ),
    source: screenLink(env, "family-history", { guardianId }),
  });
}

export async function noticesRecent(
  env: ToolEnv,
  call: CallOf<"noticesRecent">,
): Promise<AssistantPart> {
  const { t } = env;
  const list = (await listNotices(env.db, env.context)).slice(0, 20);
  return part(call.tool, {
    title: t.noticesTitle,
    lines: list.length ? [] : [t.noticesNone],
    table: table(
      [t.col.title, t.col.status, t.col.date],
      list.map((n) => [
        { text: n.title, href: `/admin/notices/${n.id}` },
        n.ended ? t.noticeStatus.ended : (t.noticeStatus[n.status] ?? n.status),
        dateOf(n.publishedAt ?? n.createdAt),
      ]),
    ),
    source: screenLink(env, "notices"),
  });
}

export async function messageFailures(
  env: ToolEnv,
  call: CallOf<"messageFailures">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "messages.read")) throw new AccessDeniedError();
  const [problems, nobody] = await Promise.all([
    listDeliveryHistory(env.db, env.context, { filter: "problems", limit: 50 }),
    listFailedJobs(env.db, env.context, 50),
  ]);
  const rows = [
    ...problems.map((d) => [
      dateOf(d.createdAt),
      d.guardianName,
      `${d.event} · ${d.channel}`,
      d.errorCode ?? d.status,
    ]),
    ...nobody.map((j) => [
      dateOf(j.finishedAt),
      t.nobody,
      `${j.event} · ${j.channel}`,
      j.errorCode ?? "—",
    ]),
  ];
  return part(call.tool, {
    title: t.failuresTitle,
    lines: [
      rows.length
        ? fill(t.failuresLine, {
            failed: problems.length,
            nobody: nobody.length,
          })
        : t.failuresNone,
    ],
    table: table(
      [t.col.date, t.col.guardian, t.col.what, t.col.reason],
      rows,
      rows.length,
    ),
    source: screenLink(env, "message-history", {}, { show: "problems" }),
    more: links(screenLink(env, "messages-settings")),
    facts: { failedMessages: problems.length, unsentJobs: nobody.length },
  });
}
