import { ButtonLink, buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { InvoicesTable } from "@/components/finance/invoice-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  INVOICE_LIST_LIMIT,
  invoiceStatusOptions,
  listFeeInvoices,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";

const m = messages.fees;

type SearchParams = Promise<{ month?: string; status?: string }>;

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("fees.read");
  const params = await searchParams;
  const month =
    typeof params.month === "string" && /^\d{4}-\d{2}$/.test(params.month)
      ? params.month
      : "";
  const status = typeof params.status === "string" ? params.status : "";
  const invoices = await listFeeInvoices(getDb(), access, {
    ...(month ? { period: month } : {}),
    ...(status ? { status } : {}),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/fees", label: m.backToFees }}
        title={m.invoicesTitle}
        description={m.invoicesIntro}
        actions={
          <ButtonLink variant="secondary" href="/admin/fees/bills">
            {messages.monthlyBills.link}
          </ButtonLink>
        }
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <form
        method="get"
        action="/admin/fees/invoices"
        className="flex flex-wrap items-end gap-3"
      >
        <div className="flex flex-col gap-1">
          <label
            htmlFor="invoice-month"
            className="text-sm font-medium text-ink"
          >
            {m.filterMonth}
          </label>
          <input
            id="invoice-month"
            type="month"
            name="month"
            defaultValue={month}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="invoice-status"
            className="text-sm font-medium text-ink"
          >
            {m.filterStatus}
          </label>
          <select
            id="invoice-status"
            name="status"
            defaultValue={status}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
          >
            <option value="">{m.anyStatus}</option>
            {invoiceStatusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonClass("secondary")}>
          {m.filter}
        </button>
      </form>
      <InvoicesTable invoices={invoices} showStudent />
      {invoices.length >= INVOICE_LIST_LIMIT ? (
        <p className="text-sm text-ink-muted">
          {m.listLimitNote.replace("{n}", String(INVOICE_LIST_LIMIT))}
        </p>
      ) : null}
    </div>
  );
}
