import { DataTable } from "@/components/ui/table";
import { ButtonLink, buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { RechargePayOnline } from "@/components/maintenance/recharge-pay-online";
import { Alert } from "@/components/ui/alert";
import { getMaintenanceGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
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
import {
  coversWhileBlocked,
  teachesWhileBlocked,
} from "@/modules/maintenance/gate";
import { listRechargeOrders } from "@/modules/maintenance/online";
import {
  confirmRechargeAction,
  mockRechargeAction,
  startRechargeAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.maintenance;

const PLAN_MONTHS = [1, 3, 6, 12] as const;

const badge: Record<MaintenanceState, string> = {
  not_started: "bg-sunken text-ink",
  active: "bg-success-soft text-success",
  ending_soon: "bg-warning-soft text-warning",
  grace: "bg-warning-soft text-warning",
  blocked: "bg-danger-soft text-danger",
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
    if (status?.state === "blocked" && teachesWhileBlocked(member.permissions))
      return (
        <div className="flex max-w-2xl flex-col gap-3">
          <PageHeader title={m.closedTitle} />
          <p>{m.closedTeacher}</p>
          <p lang="hi">{m.closedTeacherHi}</p>
          <ButtonLink href="/admin" className="self-start">
            {m.backToClasses}
          </ButtonLink>
        </div>
      );
    if (status?.state === "blocked" && coversWhileBlocked(member.permissions))
      return (
        <div className="flex max-w-2xl flex-col gap-3">
          <PageHeader title={m.closedCoverTitle} />
          <p>{m.closedCover}</p>
          <p lang="hi">{m.closedCoverHi}</p>
          <ButtonLink href="/admin/leave" className="self-start">
            {m.openLeave}
          </ButtonLink>
        </div>
      );
    if (status?.state === "blocked")
      return (
        <div className="flex max-w-2xl flex-col gap-3">
          <PageHeader title={m.title} />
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
  const ended = status.state === "grace" || status.state === "blocked";
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={
          <>
            <p lang="hi">{m.titleHi}</p>
            <p>{m.intro}</p>
          </>
        }
        actions={
          <Link href="/admin/costs" className={buttonClass("secondary")}>
            {messages.costs.title}
          </Link>
        }
      />

      <section
        aria-labelledby="status"
        className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card"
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
          <p className="text-ink-muted">{m.notStarted}</p>
        ) : null}
        {status.state === "grace" ? (
          <>
            <p className="text-ink">{fill(m.endedOn, values)}</p>
            <p lang="hi" className="text-ink">
              {fill(m.endedOnHi, values)}
            </p>
          </>
        ) : null}
        {status.state === "blocked" ? (
          <>
            <p className="text-ink">{fill(m.blockedSince, values)}</p>
            <p lang="hi" className="text-ink">
              {fill(m.blockedSinceHi, values)}
            </p>
          </>
        ) : null}
        <p className="mt-2 text-3xl font-semibold">
          {formatPaise(view.feePaise)}{" "}
          <span className="text-base font-normal text-ink-muted">
            {m.perMonth}
          </span>
        </p>
        <p className="text-sm text-ink-muted">{m.anyMonths}</p>
        <p className="text-sm text-ink-muted">{m.stacking}</p>
        <p className="text-sm text-ink-muted">{m.graceRule}</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.plans}</h2>
        <ul className="grid gap-3 sm:grid-cols-4">
          {PLAN_MONTHS.map((months) => (
            <li
              key={months}
              className="flex flex-col gap-1 rounded-control border border-line p-3 bg-surface"
            >
              <span className="font-medium">{monthsText(months)}</span>
              <span className="num text-lg">
                {formatPaise(rechargePricePaise(months))}
              </span>
              {env.MAINTENANCE_UPI_ID ? (
                <a
                  className="text-sm font-medium text-info underline"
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
          <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
            <h3 className="font-semibold">{m.online.title}</h3>
            <p className="text-sm text-ink-muted">{m.online.intro}</p>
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
          <ul className="list-disc pl-5 text-ink">
            {m.coversItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.separate}</h2>
          <ul className="list-disc pl-5 text-ink">
            {m.separateItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.history}</h2>
        {view.recharges.length ? (
          <DataTable
            caption={m.history}
            headers={[
              m.col.period,
              m.col.months,
              m.col.amount,
              m.col.paidOn,
              m.col.reference,
              m.col.note,
            ]}
            rows={view.recharges.map((r) => [
              <span key="c">
                {formatDay(r.startsOn)} – {formatDay(r.endsOn)}
              </span>,
              r.months,
              r.kind === "free" ? m.free : formatPaise(r.amountPaise),
              r.paidOn ? formatDay(r.paidOn) : "—",
              r.reference ?? "—",
              noteOf(r),
            ])}
          />
        ) : (
          <p className="text-ink-muted">{m.noHistory}</p>
        )}
        <p className="text-sm text-ink-muted">{m.onlyProvider}</p>
      </section>
    </div>
  );
}
