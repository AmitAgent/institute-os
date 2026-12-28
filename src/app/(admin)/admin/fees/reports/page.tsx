import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  ReportRangeError,
  collectionsByMethod,
  dailyCollections,
  formatDay,
  formatPaise,
  formatPeriod,
  monthlyCollections,
  monthlyMoneyOut,
  outstandingByBranchProgram,
  parseDayRange,
  parseMonthRange,
  paymentMethodLabel,
  reportToday,
  type CollectionsReport,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";

const m = messages.fees;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const text = (value: string | string[] | undefined) =>
  typeof value === "string" ? value.trim() : "";

const inputClass =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink";

function Field({
  id,
  name,
  label,
  type,
  value,
}: {
  id: string;
  name: string;
  label: string;
  type: "date" | "month";
  value: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={value}
        className={inputClass}
      />
    </div>
  );
}

function summary(report: CollectionsReport) {
  return (
    <>
      <p className="font-medium">
        {fill(m.collectionsTotal, {
          count: report.total.count,
          amount: formatPaise(report.total.totalPaise),
        })}
      </p>
      {report.reversed.count > 0 ? (
        <p className="text-sm text-ink-muted">
          {fill(m.reversedInRange, {
            count: report.reversed.count,
            amount: formatPaise(report.reversed.totalPaise),
          })}
        </p>
      ) : null}
    </>
  );
}

const money = (paise: number) => (
  <span className="num">{formatPaise(paise)}</span>
);

/** Finance reports (Phase 18B, ADR-0023). Read-only; every figure is computed from stored rows on each request. */
export default async function FinanceReportsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("fees.read");
  const params = await searchParams;
  const db = getDb();
  const today = await reportToday(db, access);

  const raw = {
    from: text(params.from),
    to: text(params.to),
    fromMonth: text(params.fromMonth),
    toMonth: text(params.toMonth),
  };
  let dayError: string | null = null;
  let range = parseDayRange({}, today);
  try {
    range = parseDayRange({ from: raw.from, to: raw.to }, today);
  } catch (error) {
    if (!(error instanceof ReportRangeError)) throw error;
    dayError = error.message;
  }
  let monthError: string | null = null;
  let months = parseMonthRange({}, today);
  try {
    months = parseMonthRange({ from: raw.fromMonth, to: raw.toMonth }, today);
  } catch (error) {
    if (!(error instanceof ReportRangeError)) throw error;
    monthError = error.message;
  }

  const [daily, methods, monthly, outstanding, moneyOut] = await Promise.all([
    dailyCollections(db, access, range),
    collectionsByMethod(db, access, range),
    monthlyCollections(db, access, months),
    outstandingByBranchProgram(db, access),
    monthlyMoneyOut(db, access, months),
  ]);
  const mo = messages.moneyOut;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/fees", label: m.backToFees }}
        title={m.reportsTitle}
        description={m.reportsIntro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.reportsLimitedNote}</Alert>
      ) : null}

      <section
        aria-labelledby="collections-heading"
        className="flex flex-col gap-4"
      >
        <h2 id="collections-heading" className="text-lg font-semibold">
          {m.collectionsHeading}
        </h2>
        <form
          method="get"
          action="/admin/fees/reports"
          className="flex flex-wrap items-end gap-3"
        >
          <Field
            id="report-from"
            name="from"
            label={m.reportFrom}
            type="date"
            value={range.from}
          />
          <Field
            id="report-to"
            name="to"
            label={m.reportTo}
            type="date"
            value={range.to}
          />
          <input type="hidden" name="fromMonth" value={months.from} />
          <input type="hidden" name="toMonth" value={months.to} />
          <button type="submit" className={buttonClass("secondary")}>
            {m.reportShow}
          </button>
        </form>
        {dayError ? <Alert variant="error">{dayError}</Alert> : null}
        <p className="text-sm text-ink-muted">
          {m.collectionsRange
            .replace("{from}", formatDay(range.from))
            .replace("{to}", formatDay(range.to))
            .replace("{zone}", daily.timeZone)}
        </p>
        {summary(daily)}
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="text-lg font-semibold">{m.dailyHeading}</h3>
            <Table
              caption={m.dailyHeading}
              headers={[m.colDay, m.colPayments, m.colTotal]}
              rows={[
                ...daily.rows.map((row) => [
                  formatDay(row.key),
                  String(row.count),
                  money(row.totalPaise),
                ]),
                [
                  <strong key="t">{m.totalRow}</strong>,
                  <strong key="c">{daily.total.count}</strong>,
                  <strong key="a">{money(daily.total.totalPaise)}</strong>,
                ],
              ]}
            />
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-lg font-semibold">{m.methodHeading}</h3>
            <Table
              caption={m.methodHeading}
              headers={[m.colMethod, m.colPayments, m.colTotal]}
              rows={[
                ...methods.rows.map((row) => [
                  paymentMethodLabel(row.key),
                  String(row.count),
                  money(row.totalPaise),
                ]),
                [
                  <strong key="t">{m.totalRow}</strong>,
                  <strong key="c">{methods.total.count}</strong>,
                  <strong key="a">{money(methods.total.totalPaise)}</strong>,
                ],
              ]}
            />
          </div>
        </div>
      </section>

      <section
        aria-labelledby="monthly-heading"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="monthly-heading" className="text-lg font-semibold">
          {m.monthlyHeading}
        </h2>
        <form
          method="get"
          action="/admin/fees/reports"
          className="flex flex-wrap items-end gap-3"
        >
          <input type="hidden" name="from" value={range.from} />
          <input type="hidden" name="to" value={range.to} />
          <Field
            id="report-from-month"
            name="fromMonth"
            label={m.reportFromMonth}
            type="month"
            value={months.from}
          />
          <Field
            id="report-to-month"
            name="toMonth"
            label={m.reportToMonth}
            type="month"
            value={months.to}
          />
          <button type="submit" className={buttonClass("secondary")}>
            {m.reportShow}
          </button>
        </form>
        {monthError ? <Alert variant="error">{monthError}</Alert> : null}
        <p className="text-sm text-ink-muted">
          {m.monthlyRange
            .replace("{from}", formatPeriod(months.from))
            .replace("{to}", formatPeriod(months.to))}
        </p>
        {summary(monthly)}
        <Table
          caption={m.monthlyHeading}
          headers={[m.colMonth, m.colPayments, m.colTotal]}
          rows={[
            ...monthly.rows.map((row) => [
              formatPeriod(row.key),
              String(row.count),
              money(row.totalPaise),
            ]),
            [
              <strong key="t">{m.totalRow}</strong>,
              <strong key="c">{monthly.total.count}</strong>,
              <strong key="a">{money(monthly.total.totalPaise)}</strong>,
            ],
          ]}
        />
      </section>

      <section
        aria-labelledby="outstanding-heading"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="outstanding-heading" className="text-lg font-semibold">
          {m.outstandingHeading}
        </h2>
        <p className="text-sm text-ink-muted">
          {m.outstandingAsOf.replace("{date}", formatDay(outstanding.asOf))}
        </p>
        <Table
          caption={m.outstandingHeading}
          emptyTitle={m.noInvoicesYet}
          headers={[
            m.colBranch,
            m.programLabel,
            m.colOpenInvoices,
            m.colBilled,
            m.colPaid,
            m.colOutstanding,
            m.colOverdue,
          ]}
          rows={
            outstanding.rows.length === 0
              ? []
              : [
                  ...outstanding.rows.map((row) => [
                    row.branchName,
                    row.programName,
                    String(row.openInvoices),
                    money(row.billedPaise),
                    money(row.paidPaise),
                    money(row.outstandingPaise),
                    money(row.overduePaise),
                  ]),
                  [
                    <strong key="t">{m.totalRow}</strong>,
                    "",
                    <strong key="o">{outstanding.total.openInvoices}</strong>,
                    <strong key="b">
                      {money(outstanding.total.billedPaise)}
                    </strong>,
                    <strong key="p">
                      {money(outstanding.total.paidPaise)}
                    </strong>,
                    <strong key="u">
                      {money(outstanding.total.outstandingPaise)}
                    </strong>,
                    <strong key="d">
                      {money(outstanding.total.overduePaise)}
                    </strong>,
                  ],
                ]
          }
        />
      </section>
      <section
        aria-labelledby="money-out-heading"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="money-out-heading" className="text-lg font-semibold">
          {mo.monthlyTitle}
        </h2>
        {can(access, "expenses.read") && !can(access, "salary.read") ? (
          <p className="text-sm text-ink-muted">
            {messages.salary.leftOutNote}
          </p>
        ) : null}
        {can(access, "fees.export") ? (
          <a
            href={`/admin/fees/export?report=money-out&from=${months.from}&to=${months.to}`}
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {mo.export}
          </a>
        ) : null}
        <Table
          caption={mo.monthlyTitle}
          headers={[
            mo.month,
            mo.concessions,
            mo.refunds,
            mo.adjustments,
            mo.expenses,
          ]}
          rows={moneyOut.map((row) => [
            row.month,
            money(row.concessionsPaise),
            money(row.refundsPaise),
            money(row.adjustmentsPaise),
            money(row.expensesPaise),
          ])}
        />
      </section>
    </div>
  );
}
