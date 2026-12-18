import { sql } from "drizzle-orm";
import { listConcessions } from "@/modules/finance/concessions";
import {
  dailyCashbook,
  listExpenses,
  monthlyMoneyOut,
} from "@/modules/finance/expenses";
import { listFeeInvoicesForStudent } from "@/modules/finance/invoices";
import { listOnlineActivity } from "@/modules/finance/online";
import { listPaymentRecords } from "@/modules/finance/payments";
import { listRefunds } from "@/modules/finance/refunds";
import {
  collectionsByMethod as byMethod,
  dailyCollections,
  outstandingByBranchProgram,
  overdueAccounts,
} from "@/modules/finance/reports";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  part,
  table,
  type AssistantPart,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { resolveGroup, resolveStudent } from "../resolve";
import { fill } from "../text";
import { dateOf, dayOf, links, money, rangeOf, screenLink } from "./common";

const accountLink = (id: string) => `/admin/fees/accounts/${id}`;

export async function pendingFees(
  env: ToolEnv,
  call: CallOf<"pendingFees">,
): Promise<AssistantPart> {
  const { t } = env;
  const o = await overdueAccounts(env.db, env.context, {}, 1000);
  const total = o.rows.reduce((n, r) => n + r.overduePaise, 0);
  return part(call.tool, {
    title: t.feesTitle,
    lines: [
      o.rows.length === 0
        ? t.feesNone
        : fill(t.feesLine, { count: o.rows.length, total: money(total) }),
    ],
    table: table(
      [t.col.student, t.col.overdue, t.col.dueSince],
      o.rows.map((r) => [
        { text: r.studentName, href: accountLink(r.feeAccountId) },
        money(r.overduePaise),
        r.oldestDueOn,
      ]),
      o.rows.length,
    ),
    source: screenLink(env, "fee-reports"),
    facts: { overdueAccounts: o.rows.length, overduePaise: total },
  });
}

export async function collections(
  env: ToolEnv,
  call: CallOf<"collections">,
): Promise<AssistantPart> {
  const { t } = env;
  const range = rangeOf(env, call.args.period);
  const c = await dailyCollections(env.db, env.context, range);
  return part(call.tool, {
    title: fill(t.collectionsTitle, { from: range.from, to: range.to }),
    lines: [
      fill(t.collectionsLine, {
        total: money(c.total.totalPaise),
        count: c.total.count,
      }),
    ],
    table: table(
      [t.col.date, t.col.payments, t.col.amount],
      c.rows.map((r) => [r.key, String(r.count), money(r.totalPaise)]),
    ),
    source: screenLink(
      env,
      "fee-reports",
      {},
      { from: range.from, to: range.to },
    ),
    facts: { collectedPaise: c.total.totalPaise, payments: c.total.count },
  });
}

export async function studentFees(
  env: ToolEnv,
  call: CallOf<"studentFees">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "fees.read")) throw new AccessDeniedError();
  const student = await resolveStudent(env, call.args.student);
  const invoices = (
    await listFeeInvoicesForStudent(env.db, env.context, student.id)
  ).filter((i) => i.status !== "cancelled");
  const accounts = [...new Set(invoices.map((i) => i.feeAccountId))];
  const billed = invoices.reduce((n, i) => n + i.totalPaise, 0);
  const due = invoices.reduce((n, i) => n + i.outstandingPaise, 0);
  const overdue = invoices
    .filter((i) => i.overdue)
    .reduce((n, i) => n + i.outstandingPaise, 0);
  const payments = [];
  for (const id of accounts)
    payments.push(
      ...(await listPaymentRecords(env.db, env.context, { feeAccountId: id })),
    );
  payments.sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  const paid = payments.filter((p) => !p.reversal).slice(0, 5);
  const rows: Cell[][] = invoices.map((i) => [
    { text: i.invoiceNumber, href: `/admin/fees/invoices/${i.id}` },
    i.period,
    money(i.totalPaise),
    money(i.outstandingPaise),
    i.overdue ? `${i.dueOn} · ${t.overdue}` : i.dueOn,
  ]);
  return part(call.tool, {
    title: fill(t.studentFeesTitle, { name: student.label }),
    lines: [
      fill(t.studentFeesLine, {
        billed: money(billed),
        due: money(due),
        overdue: money(overdue),
      }),
      ...(paid.length
        ? [
            fill(t.lastPayments, {
              list: paid
                .map(
                  (p) =>
                    `${p.receivedOn} ${money(p.amountPaise)} (${t.methods[p.method] ?? p.method})`,
                )
                .join(", "),
            }),
          ]
        : []),
    ],
    table: table(
      [t.col.invoice, t.col.period, t.col.amount, t.col.balance, t.col.due],
      rows,
      rows.length,
    ),
    source: accounts[0]
      ? {
          href: accountLink(accounts[0]),
          label: fill(t.open, { screen: t.screens.feeAccount }),
        }
      : null,
    more: links(
      ...paid.slice(0, 1).map((p) => ({
        href: `/admin/fees/payments/${p.id}/receipt`,
        label: t.lastReceipt,
      })),
    ),
    facts: { billedPaise: billed, duePaise: due, overduePaise: overdue },
  });
}

export async function feeDefaulters(
  env: ToolEnv,
  call: CallOf<"feeDefaulters">,
): Promise<AssistantPart> {
  const { t } = env;
  const o = await overdueAccounts(env.db, env.context, {}, 1000);
  let rows = o.rows;
  let label = "";
  if (call.args.group) {
    const group = await resolveGroup(env, call.args.group);
    label = group.label;
    const accounts = await env.db.execute<{ id: string }>(sql`
      select a.id from fee_accounts a where a.tenant_id = ${env.context.tenantId} and a.enrollment_id in (
        ${
          "batchId" in group
            ? sql`select enrollment_id from enrollment_batch_assignments where tenant_id = ${env.context.tenantId} and batch_id = ${group.batchId}::uuid and ended_at is null`
            : sql`select enrollment_id from enrollment_placements where tenant_id = ${env.context.tenantId} and section_id = ${group.sectionId}::uuid and ended_at is null`
        })`);
    const keep = new Set(accounts.rows.map((r) => r.id));
    rows = rows.filter((r) => keep.has(r.feeAccountId));
  }
  if (call.args.branch) {
    const want = call.args.branch.toLowerCase();
    rows = rows.filter((r) => r.branchName.toLowerCase().includes(want));
    label = [label, call.args.branch].filter(Boolean).join(" · ");
  }
  rows = [...rows].sort((a, b) =>
    call.args.sort === "days"
      ? a.oldestDueOn.localeCompare(b.oldestDueOn)
      : b.overduePaise - a.overduePaise,
  );
  const limit = call.args.limit ?? 10;
  const total = rows.reduce((n, r) => n + r.overduePaise, 0);
  const shown = rows.slice(0, limit);
  return part(call.tool, {
    title: t.defaultersTitle + (label ? ` · ${label}` : ""),
    lines: [
      rows.length
        ? fill(t.feesLine, { count: rows.length, total: money(total) })
        : t.feesNone,
    ],
    table: table(
      [t.col.student, t.col.overdue, t.col.dueSince, t.col.branch],
      shown.map((r) => [
        { text: r.studentName, href: accountLink(r.feeAccountId) },
        money(r.overduePaise),
        r.oldestDueOn,
        `${r.branchName} · ${r.programName}`,
      ]),
      rows.length,
    ),
    source: screenLink(env, "fee-reports"),
    facts: { overdueAccounts: rows.length, overduePaise: total },
  });
}

export async function collectionsByMethod(
  env: ToolEnv,
  call: CallOf<"collectionsByMethod">,
): Promise<AssistantPart> {
  const { t } = env;
  const range = rangeOf(env, call.args.period);
  const c = await byMethod(env.db, env.context, range);
  return part(call.tool, {
    title: fill(t.byMethodTitle, { period: range.label }),
    lines: [
      fill(t.collectionsLine, {
        total: money(c.total.totalPaise),
        count: c.total.count,
      }),
    ],
    table: table(
      [t.col.method, t.col.payments, t.col.amount],
      c.rows.map((r) => [
        t.methods[r.key] ?? r.key,
        String(r.count),
        money(r.totalPaise),
      ]),
    ),
    source: screenLink(
      env,
      "fee-reports",
      {},
      { from: range.from, to: range.to },
    ),
    facts: { collectedPaise: c.total.totalPaise, payments: c.total.count },
  });
}

export async function outstanding(
  env: ToolEnv,
  call: CallOf<"outstandingByBranchProgram">,
): Promise<AssistantPart> {
  const { t } = env;
  const o = await outstandingByBranchProgram(env.db, env.context);
  return part(call.tool, {
    title: fill(t.outstandingTitle, { day: o.asOf }),
    lines: [
      fill(t.outstandingLine, {
        outstanding: money(o.total.outstandingPaise),
        overdue: money(o.total.overduePaise),
        invoices: o.total.openInvoices,
      }),
    ],
    table: table(
      [t.col.branch, t.col.program, t.col.outstanding, t.col.overdue],
      o.rows.map((r) => [
        r.branchName,
        r.programName,
        money(r.outstandingPaise),
        money(r.overduePaise),
      ]),
    ),
    source: screenLink(env, "fee-reports"),
    facts: {
      outstandingPaise: o.total.outstandingPaise,
      overduePaise: o.total.overduePaise,
    },
  });
}

export async function concessionsActive(
  env: ToolEnv,
  call: CallOf<"concessionsActive">,
): Promise<AssistantPart> {
  const { t } = env;
  const list = (
    await listConcessions(env.db, env.context, { status: "approved" })
  ).filter(
    (c) => !c.ended && (!c.toMonth || c.toMonth >= env.today.slice(0, 7)),
  );
  const proposed = await listConcessions(env.db, env.context, {
    status: "proposed",
  });
  return part(call.tool, {
    title: t.concessionsTitle,
    lines: [
      fill(t.concessionsLine, {
        count: list.length,
        proposed: proposed.length,
      }),
    ],
    table: table(
      [t.col.student, t.col.type, t.col.value, t.col.from],
      list.map((c) => [
        { text: c.studentName, href: accountLink(c.feeAccountId) },
        `${c.typeName} · ${c.feeHeadName}`,
        c.percentBp !== null
          ? `${c.percentBp / 100}%`
          : money(c.amountPaise ?? 0),
        c.toMonth ? `${c.fromMonth} – ${c.toMonth}` : c.fromMonth,
      ]),
      list.length,
    ),
    source: screenLink(env, "fee-structures"),
    facts: {
      activeConcessions: list.length,
      proposedConcessions: proposed.length,
    },
  });
}

export async function refundsPending(
  env: ToolEnv,
  call: CallOf<"refundsPending">,
): Promise<AssistantPart> {
  const { t } = env;
  const list = await listRefunds(env.db, env.context, { status: "requested" });
  const total = list.reduce((n, r) => n + r.amountPaise, 0);
  return part(call.tool, {
    title: t.refundsTitle,
    lines: [
      list.length
        ? fill(t.refundsLine, { count: list.length, total: money(total) })
        : t.refundsNone,
    ],
    table: table(
      [t.col.student, t.col.amount, t.col.requestedBy, t.col.date],
      list.map((r) => [
        { text: r.studentName, href: `/admin/fees/payments/${r.paymentId}` },
        money(r.amountPaise),
        r.requestedByName,
        dateOf(r.createdAt),
      ]),
      list.length,
    ),
    source: screenLink(env, "refunds"),
    facts: { refundsWaiting: list.length, refundsPaise: total },
  });
}

export async function expenses(
  env: ToolEnv,
  call: CallOf<"expenses">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "expenses.read")) throw new AccessDeniedError();
  const range = rangeOf(env, call.args.period);
  const list = (await listExpenses(env.db, env.context, range)).filter(
    (e) => !e.voided,
  );
  const byCategory = new Map<string, number>();
  for (const e of list)
    byCategory.set(
      e.categoryName,
      (byCategory.get(e.categoryName) ?? 0) + e.amountPaise,
    );
  const total = list.reduce((n, e) => n + e.amountPaise, 0);
  return part(call.tool, {
    title: fill(t.expensesTitle, { period: range.label }),
    lines: [fill(t.expensesLine, { count: list.length, total: money(total) })],
    table: table(
      [t.col.category, t.col.amount],
      [...byCategory]
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => [k, money(v)]),
    ),
    source: screenLink(env, "expenses", {}, { from: range.from, to: range.to }),
    facts: { expensesPaise: total, expenses: list.length },
  });
}

export async function cashbookToday(
  env: ToolEnv,
  call: CallOf<"cashbookToday">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "expenses.read")) throw new AccessDeniedError();
  const day = dayOf(env, call.args.day);
  const c = await dailyCashbook(env.db, env.context, { from: day, to: day });
  const rows = Object.entries(c.totals)
    .filter(([, v]) => v.inPaise || v.outPaise)
    .map(([k, v]) => [t.methods[k] ?? k, money(v.inPaise), money(v.outPaise)]);
  return part(call.tool, {
    title: fill(t.cashbookTitle, { day }),
    lines: [
      fill(t.cashbookLine, {
        in: money(c.inPaise),
        out: money(c.outPaise),
        net: money(c.inPaise - c.outPaise),
      }),
    ],
    table: table([t.col.method, t.col.moneyIn, t.col.moneyOut], rows),
    source: screenLink(env, "cashbook", {}, { from: day, to: day }),
    facts: { inPaise: c.inPaise, outPaise: c.outPaise },
  });
}

export async function moneyInOut(
  env: ToolEnv,
  call: CallOf<"moneyInOut">,
): Promise<AssistantPart> {
  const { t } = env;
  const range = rangeOf(env, call.args.period);
  const month = range.from.slice(0, 7);
  const [collected, out] = await Promise.all([
    dailyCollections(env.db, env.context, range),
    monthlyMoneyOut(env.db, env.context, {
      from: month,
      to: range.to.slice(0, 7),
    }),
  ]);
  const sum = (
    k:
      | "refundsPaise"
      | "adjustmentsPaise"
      | "expensesPaise"
      | "concessionsPaise",
  ) => out.reduce((n, m) => n + m[k], 0);
  const moneyOut = sum("refundsPaise") + sum("expensesPaise");
  return part(call.tool, {
    title: fill(t.inOutTitle, { period: range.label }),
    lines: [
      fill(t.inOutLine, {
        in: money(collected.total.totalPaise),
        out: money(moneyOut),
        net: money(collected.total.totalPaise - moneyOut),
      }),
    ],
    table: table(
      [t.col.what, t.col.amount],
      [
        [t.inOut.collected, money(collected.total.totalPaise)],
        [t.inOut.expenses, money(sum("expensesPaise"))],
        [t.inOut.refunds, money(sum("refundsPaise"))],
        [t.inOut.adjustments, money(sum("adjustmentsPaise"))],
        [t.inOut.concessions, money(sum("concessionsPaise"))],
      ],
    ),
    source: screenLink(env, "cashbook", {}, { from: range.from, to: range.to }),
    facts: { inPaise: collected.total.totalPaise, outPaise: moneyOut },
  });
}

export async function onlinePayments(
  env: ToolEnv,
  call: CallOf<"onlinePayments">,
): Promise<AssistantPart> {
  const { t } = env;
  const range = rangeOf(env, call.args.period);
  const { intents } = await listOnlineActivity(env.db, env.context);
  const inRange = intents.filter((i) => {
    const d = dateOf(i.createdAt);
    return d >= range.from && d <= range.to;
  });
  const paid = inRange.filter((i) => i.status === "paid");
  const total = paid.reduce((n, i) => n + i.amountPaise, 0);
  return part(call.tool, {
    title: fill(t.onlineTitle, { period: range.label }),
    lines: [
      fill(t.onlineLine, {
        attempts: inRange.length,
        paid: paid.length,
        total: money(total),
      }),
    ],
    table: table(
      [t.col.student, t.col.invoice, t.col.amount, t.col.status, t.col.date],
      inRange.map((i) => [
        i.studentName,
        i.invoiceNumber,
        money(i.amountPaise),
        t.onlineStatus[i.status],
        dateOf(i.createdAt),
      ]),
      inRange.length,
    ),
    source: screenLink(
      env,
      "online-payments",
      {},
      { month: range.from.slice(0, 7) },
    ),
    facts: {
      onlineAttempts: inRange.length,
      onlinePaid: paid.length,
      onlinePaidPaise: total,
    },
  });
}
