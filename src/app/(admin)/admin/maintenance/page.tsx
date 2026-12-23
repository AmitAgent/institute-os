import Link from "next/link";
import { RechargePayOnline } from "@/components/maintenance/recharge-pay-online";
import { Alert } from "@/components/ui/alert";
import { getMaintenanceGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { messages } from "@/lib/messages";
import { formatDay, formatPaise } from "@/modules/finance";
import {
  getRequestMaintenance,
  requireMember,
  requirePermission,
} from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  addDays,
  getMaintenanceView,
  type MaintenanceRecharge,
  type MaintenanceState,
  rechargePricePaise,
} from "@/modules/maintenance";
import { listRechargeOrders } from "@/modules/maintenance/online";
import {
  confirmRechargeAction,
  mockRechargeAction,
  startRechargeAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.maintenance;
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

const PLAN_MONTHS = [1, 3, 6, 12] as const;

const badge: Record<MaintenanceState, string> = {
  not_started: "bg-slate-100 text-slate-900",
  active: "bg-green-100 text-green-900",
  ending_soon: "bg-amber-100 text-amber-900",
  grace: "bg-orange-100 text-orange-900",
  blocked: "bg-red-100 text-red-900",
};

const monthsText = (n: number) =>
  n === 1 ? m.monthOne : fill(m.monthsLabel, { n: String(n) });

/** A UPI link (opens any UPI app on a phone) for exactly one recharge amount. */
function upiLink(upi: string, payee: string | undefined, months: number) {
  const params = new URLSearchParams({
    pa: upi,
    am: (rechargePricePaise(months) / 100).toFixed(2),
    cu: "INR",
    tn: `Institute OS recharge ${months} month${months === 1 ? "" : "s"}`,
  });
  if (payee) params.set("pn", payee);
  return `upi://pay?${params.toString()}`;
}

function noteOf(r: MaintenanceRecharge) {
  if (r.status === "cancelled")
    return fill(m.cancelled, { note: r.cancelNote ?? "" });
  return r.note ?? "—";
}

/**
 * Institute OS maintenance recharge (Phase 57.1, ADR-0062 amended): the owner sees how long the system is paid for, what a
 * recharge costs, how to pay and past recharges. Read only: recharges are recorded by the provider. While the admin
 * site is blocked this is the only admin page that opens; other staff see a short "ask the owner" note.
 */
export default async function MaintenancePage() {
  const member = await requireMember({ nextPath: "/admin/maintenance" });
  if (!can(member, "maintenance.view")) {
    const status = await getRequestMaintenance();
    if (status?.state === "blocked")
      return (
        <div className="flex max-w-2xl flex-col gap-3">
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <Alert variant="error">
            <p>{m.blockedStaff}</p>
            <p lang="hi">{m.blockedStaffHi}</p>
          </Alert>
        </div>
      );
  }
  const access = await requirePermission("maintenance.view");
  const view = await getMaintenanceView(getDb(), access);
  const env = getEnv();
  const online = getMaintenanceGateway().kind !== "off";
  const orders = online ? await listRechargeOrders(getDb(), access) : [];
  const { status } = view;
  const values = {
    date: status.validUntil ? formatDay(status.validUntil) : "",
    days: String(status.daysLeft ?? ""),
    blocks: status.graceUntil ? formatDay(addDays(status.graceUntil, 1)) : "",
  };
  const th = "border-b border-slate-300 px-2 py-2 text-left font-medium";
  const td = "border-b border-slate-200 px-2 py-2";
  const ended = status.state === "grace" || status.state === "blocked";
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p lang="hi" className="text-slate-700">
          {m.titleHi}
        </p>
        <Link
          href="/admin/costs"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {messages.costs.title}
        </Link>
        <p className="text-slate-700">{m.intro}</p>
      </div>

      <section
        aria-labelledby="status"
        className="flex flex-col gap-2 rounded-lg border border-slate-300 p-5"
      >
        <h2 id="status" className="sr-only">
          {m.title}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`rounded-full px-3 py-1 text-sm font-medium ${badge[status.state]}`}
          >
            {m.state[status.state]}
          </span>
          {status.state === "active" || status.state === "ending_soon" ? (
            <span className="text-lg font-medium">
              {fill(
                status.daysLeft === 1 ? m.validTillOne : m.validTill,
                values,
              )}
            </span>
          ) : null}
        </div>
        {status.state === "not_started" ? (
          <p className="text-slate-700">{m.notStarted}</p>
        ) : null}
        {status.state === "grace" ? (
          <>
            <p className="text-slate-800">{fill(m.endedOn, values)}</p>
            <p lang="hi" className="text-slate-800">
              {fill(m.endedOnHi, values)}
            </p>
          </>
        ) : null}
        {status.state === "blocked" ? (
          <>
            <p className="text-slate-800">{fill(m.blockedSince, values)}</p>
            <p lang="hi" className="text-slate-800">
              {fill(m.blockedSinceHi, values)}
            </p>
          </>
        ) : null}
        <p className="mt-2 text-3xl font-semibold">
          {formatPaise(view.feePaise)}{" "}
          <span className="text-base font-normal text-slate-700">
            {m.perMonth}
          </span>
        </p>
        <p className="text-sm text-slate-700">{m.anyMonths}</p>
        <p className="text-sm text-slate-700">{m.stacking}</p>
        <p className="text-sm text-slate-700">{m.graceRule}</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.plans}</h2>
        <ul className="grid gap-3 sm:grid-cols-4">
          {PLAN_MONTHS.map((months) => (
            <li
              key={months}
              className="flex flex-col gap-1 rounded-md border border-slate-300 p-3"
            >
              <span className="font-medium">{monthsText(months)}</span>
              <span className="font-mono text-lg">
                {formatPaise(rechargePricePaise(months))}
              </span>
              {env.MAINTENANCE_UPI_ID ? (
                <a
                  className="text-sm font-medium text-sky-800 underline"
                  href={upiLink(
                    env.MAINTENANCE_UPI_ID,
                    env.MAINTENANCE_PAYEE_NAME,
                    months,
                  )}
                >
                  {fill(m.payNow, {
                    amount: formatPaise(rechargePricePaise(months)),
                  })}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
        {online ? (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-300 p-4">
            <h3 className="font-semibold">{m.online.title}</h3>
            <p className="text-sm text-slate-700">{m.online.intro}</p>
            <RechargePayOnline
              priceOf={Object.fromEntries(
                PLAN_MONTHS.map((n) => [n, rechargePricePaise(n)]),
              )}
              start={startRechargeAction}
              confirm={confirmRechargeAction}
              mockPay={mockRechargeAction}
            />
            {orders.length ? (
              <details className="text-sm">
                <summary className="min-h-11 cursor-pointer py-2">
                  {m.online.recent}
                </summary>
                <ul className="flex flex-col gap-1">
                  {orders.map((o) => (
                    <li key={o.id}>
                      {o.createdAt.toISOString().slice(0, 10)} ·{" "}
                      {monthsText(o.months)} · {formatPaise(o.amountPaise)} ·{" "}
                      {
                        m.online.status[
                          o.status as keyof typeof m.online.status
                        ]
                      }
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        <Alert variant={ended ? "warning" : "info"}>
          <p className="font-medium">{m.howToPay}</p>
          <p>
            {env.MAINTENANCE_UPI_ID
              ? fill(m.payUpi, {
                  upi: env.MAINTENANCE_UPI_ID,
                  payee: env.MAINTENANCE_PAYEE_NAME
                    ? ` (${env.MAINTENANCE_PAYEE_NAME})`
                    : "",
                })
              : m.payAsk}
          </p>
        </Alert>
      </section>

      <div className="grid gap-6 sm:grid-cols-2">
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.covers}</h2>
          <ul className="list-disc pl-5 text-slate-800">
            {m.coversItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.separate}</h2>
          <ul className="list-disc pl-5 text-slate-800">
            {m.separateItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.history}</h2>
        {view.recharges.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th className={th}>{m.col.period}</th>
                  <th className={`${th} text-right`}>{m.col.months}</th>
                  <th className={`${th} text-right`}>{m.col.amount}</th>
                  <th className={th}>{m.col.paidOn}</th>
                  <th className={th}>{m.col.reference}</th>
                  <th className={th}>{m.col.note}</th>
                </tr>
              </thead>
              <tbody>
                {view.recharges.map((r) => (
                  <tr
                    key={r.id}
                    className={
                      r.status === "cancelled" ? "text-slate-500" : undefined
                    }
                  >
                    <td className={td}>
                      {formatDay(r.startsOn)} – {formatDay(r.endsOn)}
                    </td>
                    <td className={`${td} text-right`}>{r.months}</td>
                    <td className={`${td} text-right font-mono`}>
                      {r.kind === "free" ? m.free : formatPaise(r.amountPaise)}
                    </td>
                    <td className={td}>
                      {r.paidOn ? formatDay(r.paidOn) : "—"}
                    </td>
                    <td className={`${td} font-mono`}>{r.reference ?? "—"}</td>
                    <td className={td}>{noteOf(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-slate-700">{m.noHistory}</p>
        )}
        <p className="text-sm text-slate-700">{m.onlyProvider}</p>
      </section>
    </div>
  );
}
