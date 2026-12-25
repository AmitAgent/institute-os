import Link from "next/link";
import { FieldsForm } from "@/components/super/fields";
import { SuperHeader } from "@/components/super/super-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import { providerToday } from "@/modules/super-admin/input";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { getReport, type ReportRow } from "@/modules/super-admin/reports";
import { requireProvider } from "@/modules/super-admin/session";
import { addCostAction, removeCostAction } from "./actions";

const m = messages.superAdmin;
const r = m.reports;
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const money = (paise: number) =>
  paise < 0 ? `−${formatPaise(-paise)}` : formatPaise(paise);
const cells = (row: Omit<ReportRow, "slug">) =>
  [row.recharge, row.setup, row.helper, row.other, row.result].map(money);
const headers = [r.recharge, r.setup, r.helper, r.other, r.result];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const provider = await requireProvider();
  const { month: asked } = await searchParams;
  const now = providerToday().slice(0, 7);
  const month =
    typeof asked === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(asked)
      ? asked
      : now;
  const [report, institutes] = await Promise.all([
    getReport(month),
    listInstitutes(),
  ]);
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold">{r.title}</h1>
          <p className="text-slate-700">{r.intro}</p>
        </div>
        {report.unreachable.length ? (
          <Alert variant="warning">
            {r.unreachable.replace("{names}", report.unreachable.join(", "))}
          </Alert>
        ) : null}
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
          <h2 className="text-xl font-semibold">{monthName(month)}</h2>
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
                          className="inline-flex min-h-11 items-center underline"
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
          <h2 className="text-xl font-semibold">{r.year}</h2>
          <Table
            caption={r.year}
            headers={[r.month, ...headers]}
            rows={report.year.map((row) => [
              <Link
                key="month"
                href={`/super/reports?month=${row.month}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {monthName(row.month)}
              </Link>,
              ...cells(row),
            ])}
          />
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">
            {r.costs}: {monthName(month)}
          </h2>
          <Table
            caption={r.costs}
            headers={[r.paidOn, r.costFor, r.label, m.col.amount, r.remove]}
            emptyTitle={r.noCosts}
            rows={report.costs.map((c) => [
              formatDay(c.paidOn),
              c.instituteSlug ?? r.shared,
              c.label,
              formatPaise(c.amountPaise),
              <FieldsForm
                key={c.id}
                action={removeCostAction}
                hidden={{ id: c.id }}
                fields={[]}
                submitLabel={r.remove}
                pendingLabel={m.saving}
                variant="secondary"
              />,
            ])}
          />
        </section>
        <section className="flex max-w-xl flex-col gap-3 rounded-lg border border-slate-300 p-4">
          <h2 className="text-xl font-semibold">{r.addCost}</h2>
          <FieldsForm
            action={addCostAction}
            fields={[
              {
                name: "slug",
                label: r.costFor,
                type: "select",
                options: [
                  { value: "", label: r.shared },
                  ...institutes.map((i) => ({
                    value: i.slug,
                    label: i.reachable ? i.name : i.slug,
                  })),
                ],
              },
              {
                name: "label",
                label: r.label,
                hint: r.labelHint,
                maxLength: 120,
                required: true,
              },
              {
                name: "amount",
                label: r.amount,
                maxLength: 15,
                required: true,
              },
              {
                name: "paidOn",
                label: r.paidOn,
                type: "date",
                required: true,
                saved: providerToday(),
              },
            ]}
            submitLabel={r.addCost}
            pendingLabel={m.saving}
          />
        </section>
      </main>
    </>
  );
}
