import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { messages } from "@/lib/messages";
import { formatDay, formatPaise } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import {
  getMaintenanceView,
  MAINTENANCE_DUE_DAY,
  type MaintenanceMonth,
} from "@/modules/maintenance";

export const dynamic = "force-dynamic";

const m = messages.maintenance;
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));

function statusWord(row: MaintenanceMonth) {
  if (row.status === "due")
    return row.overdue ? m.status.overdue : m.status.due;
  return m.status[row.status];
}

const badge: Record<string, string> = {
  paid: "bg-green-100 text-green-900",
  waived: "bg-slate-100 text-slate-900",
  due: "bg-amber-100 text-amber-900",
  overdue: "bg-red-100 text-red-900",
};
const badgeOf = (row: MaintenanceMonth) =>
  badge[row.status === "due" && row.overdue ? "overdue" : row.status];

/**
 * Institute OS maintenance charge (Phase 57, ADR-0062): the owner sees the fixed monthly amount, what it covers, what
 * is paid separately, this month's status and earlier months. Read only: payments are recorded by the provider.
 */
export default async function MaintenancePage() {
  const access = await requirePermission("maintenance.view");
  const view = await getMaintenanceView(getDb(), access);
  const env = getEnv();
  const current = view.current;
  const th = "border-b border-slate-300 px-2 py-2 text-left font-medium";
  const td = "border-b border-slate-200 px-2 py-2";
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p lang="hi" className="text-slate-700">
          {m.titleHi}
        </p>
        <p className="text-slate-700">{m.intro}</p>
      </div>

      <section
        aria-labelledby="fee"
        className="flex flex-col gap-2 rounded-lg border border-slate-300 p-5"
      >
        <h2 id="fee" className="sr-only">
          {m.title}
        </h2>
        <p className="text-4xl font-semibold">
          {formatPaise(view.feePaise)}{" "}
          <span className="text-base font-normal text-slate-700">
            {m.perMonth}
          </span>
        </p>
        <p className="text-sm text-slate-700">
          {fill(m.fixed, { day: String(MAINTENANCE_DUE_DAY) })}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="font-medium">
            {m.thisMonth}: {monthLabel(current.month)}
          </span>
          <span
            className={`rounded-full px-3 py-1 text-sm font-medium ${badgeOf(current)}`}
          >
            {statusWord(current)}
          </span>
        </div>
        <p className="text-sm text-slate-700">
          {current.status === "paid"
            ? fill(m.paidOnRef, {
                date: formatDay(current.paidOn!),
                ref: current.reference ?? "",
              })
            : current.status === "waived"
              ? fill(m.waivedNote, { note: current.note ?? "" })
              : fill(m.dueBy, { date: formatDay(current.dueOn) })}
        </p>
      </section>

      {current.status === "due" ? (
        <Alert variant={current.overdue ? "warning" : "info"}>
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
      ) : null}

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
        {view.history.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th className={th}>{m.col.month}</th>
                  <th className={`${th} text-right`}>{m.col.amount}</th>
                  <th className={th}>{m.col.status}</th>
                  <th className={th}>{m.col.paidOn}</th>
                  <th className={th}>{m.col.reference}</th>
                  <th className={th}>{m.col.note}</th>
                </tr>
              </thead>
              <tbody>
                {view.history.map((row) => (
                  <tr key={row.month}>
                    <td className={td}>{monthLabel(row.month)}</td>
                    <td className={`${td} text-right font-mono`}>
                      {formatPaise(row.amountPaise)}
                    </td>
                    <td className={td}>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${badgeOf(row)}`}
                      >
                        {statusWord(row)}
                      </span>
                    </td>
                    <td className={td}>
                      {row.paidOn ? formatDay(row.paidOn) : "—"}
                    </td>
                    <td className={`${td} font-mono`}>
                      {row.reference ?? "—"}
                    </td>
                    <td className={td}>{row.note ?? "—"}</td>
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
