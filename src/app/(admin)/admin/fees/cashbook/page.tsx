import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  CASHBOOK_METHODS,
  dailyCashbook,
  formatDay,
  formatPaise,
  methodReconciliation,
  parseDayRange,
  ReportRangeError,
  reportToday,
  type DayRange,
} from "@/modules/finance";
import type { MoneyOutMethod } from "@/lib/db/schema/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";

const m = messages.moneyOut;
const cell = "border-b border-line px-2 py-2 text-right num";

/** The daily cashbook and the match-to-statement list for one method (Phase 42). */
export default async function CashbookPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; method?: string }>;
}) {
  const access = await requirePermission("expenses.read");
  const q = await searchParams;
  const db = getDb();
  const today = await reportToday(db, access);
  let range: DayRange;
  let rangeError: string | null = null;
  try {
    range = parseDayRange(q, today, 62);
  } catch (error) {
    if (!(error instanceof ReportRangeError)) throw error;
    rangeError = error.message;
    range = parseDayRange({}, today, 62);
  }
  const method = (CASHBOOK_METHODS as string[]).includes(q.method ?? "")
    ? (q.method as MoneyOutMethod)
    : "upi";
  const [book, reconciliation] = await Promise.all([
    dailyCashbook(db, access, range),
    methodReconciliation(db, access, range, method),
  ]);
  const exportable = can(access, "fees.export");
  const query = `from=${range.from}&to=${range.to}`;
  const days = book.days.filter((d) => d.inPaise > 0 || d.outPaise > 0);
  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/fees", label: messages.fees.title }}
        title={m.cashbookTitle}
        description={m.cashbookIntro}
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.from}
          <input
            type="date"
            name="from"
            defaultValue={range.from}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.to}
          <input
            type="date"
            name="to"
            defaultValue={range.to}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.method}
          <select
            name="method"
            defaultValue={method}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-3"
          >
            {CASHBOOK_METHODS.map((k) => (
              <option key={k} value={k}>
                {m.methods[k]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          {m.show}
        </button>
        {exportable ? (
          <a
            href={`/admin/fees/export?report=cashbook&${query}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.export}
          </a>
        ) : null}
      </form>
      {rangeError ? <Alert variant="error">{rangeError}</Alert> : null}
      {!can(access, "salary.read") ? (
        <Alert variant="info">{messages.salary.leftOutNote}</Alert>
      ) : null}
      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="min-w-full text-sm">
          <thead className="bg-sunken">
            <tr>
              <th className="border-b border-line px-2 py-2 text-left">
                {m.day}
              </th>
              {CASHBOOK_METHODS.map((k) => (
                <th
                  key={k}
                  colSpan={2}
                  className="border-b border-line px-2 py-2 text-center"
                >
                  {m.methods[k]}
                </th>
              ))}
              <th className="border-b border-line px-2 py-2 text-right">
                {m.net}
              </th>
            </tr>
            <tr>
              <th />
              {CASHBOOK_METHODS.flatMap((k) => [
                <th key={`${k}-in`} className={cell}>
                  {m.moneyIn}
                </th>,
                <th key={`${k}-out`} className={cell}>
                  {m.moneyOut}
                </th>,
              ])}
              <th />
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <th
                  scope="row"
                  className="border-b border-line px-2 py-2 text-left font-normal"
                >
                  {formatDay(d.day)}
                </th>
                {CASHBOOK_METHODS.flatMap((k) => [
                  <td key={`${k}-in`} className={cell}>
                    {formatPaise(d.byMethod[k].inPaise)}
                  </td>,
                  <td key={`${k}-out`} className={cell}>
                    {formatPaise(d.byMethod[k].outPaise)}
                  </td>,
                ])}
                <td className={cell}>{formatPaise(d.inPaise - d.outPaise)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row" className="px-2 py-2 text-left">
                {m.total}
              </th>
              {CASHBOOK_METHODS.flatMap((k) => [
                <td key={`${k}-in`} className={cell}>
                  {formatPaise(book.totals[k].inPaise)}
                </td>,
                <td key={`${k}-out`} className={cell}>
                  {formatPaise(book.totals[k].outPaise)}
                </td>,
              ])}
              <td className={cell}>
                {formatPaise(book.inPaise - book.outPaise)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">
          {m.reconciliationTitle}: {m.methods[method]}
        </h2>
        <p className="text-ink-muted">{m.reconciliationIntro}</p>
        {exportable ? (
          <a
            href={`/admin/fees/export?report=reconciliation&method=${method}&${query}`}
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {m.export}
          </a>
        ) : null}
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="min-w-full text-sm">
            <thead className="bg-sunken">
              <tr>
                <th className="border-b border-line px-2 py-2 text-left">
                  {m.day}
                </th>
                <th className="border-b border-line px-2 py-2 text-left">
                  {m.adjustmentKind}
                </th>
                <th className="border-b border-line px-2 py-2 text-left">
                  {m.reference}
                </th>
                <th className="border-b border-line px-2 py-2 text-left" />
                <th className={cell}>{m.moneyIn}</th>
                <th className={cell}>{m.moneyOut}</th>
              </tr>
            </thead>
            <tbody>
              {reconciliation.lines.map((l, i) => (
                <tr key={i}>
                  <td className="border-b border-line px-2 py-2">
                    {formatDay(l.day)}
                  </td>
                  <td className="border-b border-line px-2 py-2">
                    {l.kind === "payment"
                      ? m.kindPayment
                      : l.kind === "refund"
                        ? m.kindRefund
                        : m.kindExpense}
                  </td>
                  <td className="border-b border-line px-2 py-2 num">
                    {l.reference ?? "—"}
                  </td>
                  <td className="border-b border-line px-2 py-2">{l.label}</td>
                  <td className={cell}>
                    {l.direction === "in" ? formatPaise(l.paise) : ""}
                  </td>
                  <td className={cell}>
                    {l.direction === "out" ? formatPaise(l.paise) : ""}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <th colSpan={4} scope="row" className="px-2 py-2 text-left">
                  {m.total}
                </th>
                <td className={cell}>{formatPaise(reconciliation.inPaise)}</td>
                <td className={cell}>{formatPaise(reconciliation.outPaise)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
