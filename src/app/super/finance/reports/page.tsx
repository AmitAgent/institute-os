import Link from "next/link";
import { FinancePage, money } from "@/app/super/_components/finance-parts";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { providerToday } from "@/modules/super-admin/input";
import { requirePartner } from "@/modules/super-admin/partners";
import { getReport, type ReportRow } from "@/modules/super-admin/reports";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin;
const r = m.finance.reports;
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const cells = (row: Omit<ReportRow, "slug">) =>
  [row.maintenance, row.setup, row.expense, row.result].map(money);
const headers = [r.maintenance, r.setup, r.expense, r.result];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const { month: asked } = await searchParams;
  const now = providerToday().slice(0, 7);
  const month =
    typeof asked === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(asked)
      ? asked
      : now;
  const report = await getReport(month);
  return (
    <FinancePage partner={partner} title={r.title} intro={r.intro}>
      <form className="flex flex-wrap items-end gap-3">
        <FormField
          key={month}
          label={r.month}
          name="month"
          type="month"
          defaultValue={month}
          max={now}
        />
        <Button type="submit" variant="secondary">
          {r.show}
        </Button>
      </form>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{monthName(month)}</h2>
        <Table
          caption={monthName(month)}
          headers={[m.col.institute, ...headers]}
          emptyTitle={r.noEntries}
          rows={
            report.rows.length
              ? [
                  ...report.rows.map((row) => [
                    row.slug === null ? (
                      r.shared
                    ) : (
                      <Link
                        key="slug"
                        href={`/super/institutes/${row.slug}`}
                        className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                      >
                        {row.slug}
                      </Link>
                    ),
                    ...cells(row),
                  ]),
                  [
                    <strong key="total">{r.total}</strong>,
                    ...cells(report.total),
                  ],
                ]
              : []
          }
        />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{r.year}</h2>
        <Table
          caption={r.year}
          headers={[r.month, ...headers]}
          rows={report.year.map((row) => [
            <Link
              key="month"
              href={`/super/finance/reports?month=${row.month}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {monthName(row.month)}
            </Link>,
            ...cells(row),
          ])}
        />
      </section>
    </FinancePage>
  );
}
