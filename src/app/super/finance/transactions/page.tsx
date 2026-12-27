import { randomUUID } from "node:crypto";
import Link from "next/link";
import { FieldsForm } from "@/components/super/fields";
import {
  fill,
  FinancePage,
  indiaTime,
  money,
  moneyFields,
  panel,
} from "@/app/super/_components/finance-parts";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Table } from "@/components/ui/table";
import { LEDGER_TYPES } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import {
  historyFilter,
  listTransactions,
  MOVEMENTS,
} from "@/modules/super-admin/finance";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { txnNumber } from "@/modules/super-admin/ledger";
import { listPartners, requirePartner } from "@/modules/super-admin/partners";
import { requireProvider } from "@/modules/super-admin/session";
import { recordMovementAction } from "../actions";

const m = messages.superAdmin;
const f = m.finance;

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const filter = historyFilter(await searchParams);
  const [{ rows, more }, partners, institutes] = await Promise.all([
    listTransactions(filter),
    listPartners(),
    listInstitutes(),
  ]);
  const page = (n: number) => {
    const query = new URLSearchParams({ page: String(n) });
    for (const key of ["partner", "type", "from", "to"] as const)
      if (filter[key]) query.set(key, filter[key]);
    return `/super/finance/transactions?${query}`;
  };
  const select = (
    name: "partner" | "type",
    label: string,
    options: [string, string][],
  ) => (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select
        key={filter[name] ?? ""}
        name={name}
        defaultValue={filter[name] ?? ""}
        className="min-h-11 rounded-control border border-line-strong px-3 py-2 bg-surface"
      >
        <option value="">{f.filter.all}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <FinancePage partner={partner} title={f.nav.transactions} intro={f.intro}>
      <section className={panel}>
        <h2 className="text-lg font-semibold">{f.record}</h2>
        <p className="text-ink-muted">
          {fill(f.recordIntro, { name: partner.partnerName })}
        </p>
        <FieldsForm
          action={recordMovementAction}
          // A new key each time the page is made: sending the same form twice records once.
          hidden={{ key: randomUUID() }}
          fields={[
            {
              name: "type",
              label: f.type,
              type: "select",
              required: true,
              options: [
                { value: "", label: m.choose },
                ...MOVEMENTS.map((v) => ({ value: v, label: f.forms[v] })),
              ],
            },
            {
              name: "purpose",
              label: f.purpose,
              hint: f.purposeHint,
              maxLength: 200,
              required: true,
            },
            {
              name: "slug",
              label: f.forInstitute,
              type: "select",
              options: [
                { value: "", label: f.noInstitute },
                ...institutes.map((i) => ({
                  value: i.slug,
                  label: i.reachable ? i.name : i.slug,
                })),
              ],
            },
            ...moneyFields(),
          ]}
          submitLabel={f.submit}
          pendingLabel={f.recording}
        />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{f.history}</h2>
        <form className="flex flex-wrap items-end gap-3">
          {select(
            "partner",
            f.filter.partner,
            partners.map((p) => [p.id, p.name]),
          )}
          {select(
            "type",
            f.filter.type,
            LEDGER_TYPES.map((v) => [v, f.types[v]]),
          )}
          <FormField
            key={`from${filter.from}`}
            label={f.filter.from}
            name="from"
            type="date"
            defaultValue={filter.from}
          />
          <FormField
            key={`to${filter.to}`}
            label={f.filter.to}
            name="to"
            type="date"
            defaultValue={filter.to}
          />
          <Button type="submit" variant="secondary">
            {f.filter.show}
          </Button>
        </form>
        <Table
          caption={f.history}
          headers={[
            f.number,
            f.paidOn,
            f.typeShort,
            f.who,
            f.purpose,
            m.col.amount,
            f.cashBefore,
            f.cashAfter,
            f.reference,
            f.by,
          ]}
          emptyTitle={f.noHistory}
          rows={rows.map((r) => [
            txnNumber(r.number),
            formatDay(r.effectiveOn),
            f.types[r.type],
            [r.partner, r.instituteSlug].filter(Boolean).join(" · ") || m.none,
            <span key="purpose" className="flex flex-col">
              <span className="break-words">{r.purpose}</span>
              {r.description ? (
                <span className="break-words whitespace-pre-line text-ink-muted">
                  {r.description}
                </span>
              ) : null}
              {r.reversedBy ? (
                <strong>
                  {fill(f.reversedBy, { number: txnNumber(r.reversedBy) })}
                </strong>
              ) : null}
              {r.reverses ? (
                <strong>
                  {fill(f.reverses, { number: txnNumber(r.reverses) })}
                </strong>
              ) : null}
            </span>,
            money(r.amountPaise),
            r.cashBefore === null ? m.none : money(r.cashBefore),
            r.cashAfter === null ? m.none : money(r.cashAfter),
            [r.method ? f.methods[r.method] : null, r.reference]
              .filter(Boolean)
              .join(" · ") || m.none,
            <span key="by" className="flex flex-col">
              <span>
                {r.createdByName === "server" ? f.server : r.createdByName}
              </span>
              <span className="text-ink-muted">{indiaTime(r.createdAt)}</span>
            </span>,
          ])}
        />
        <div className="flex gap-4">
          {filter.page > 1 ? (
            <Link
              href={page(filter.page - 1)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {f.filter.newer}
            </Link>
          ) : null}
          {more ? (
            <Link
              href={page(filter.page + 1)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {f.filter.older}
            </Link>
          ) : null}
        </div>
      </section>
    </FinancePage>
  );
}
