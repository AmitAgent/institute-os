import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { PaymentsTable } from "@/components/finance/payment-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  PAYMENT_LIST_LIMIT,
  listPaymentRecords,
  paymentMethodOptions,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";

const m = messages.fees;

type SearchParams = Promise<{ method?: string }>;

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("fees.read");
  const params = await searchParams;
  const method = typeof params.method === "string" ? params.method : "";
  const payments = await listPaymentRecords(
    getDb(),
    access,
    method ? { method } : {},
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/fees", label: m.backToFees }}
        title={m.paymentsTitle}
        description={m.paymentsIntro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <form
        method="get"
        action="/admin/fees/payments"
        className="flex flex-wrap items-end gap-3"
      >
        <div className="flex flex-col gap-1">
          <label
            htmlFor="payment-method"
            className="text-sm font-medium text-ink"
          >
            {m.filterMethod}
          </label>
          <select
            id="payment-method"
            name="method"
            defaultValue={method}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
          >
            <option value="">{m.anyMethod}</option>
            {paymentMethodOptions.map((option) => (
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
      <PaymentsTable payments={payments} showStudent />
      {payments.length >= PAYMENT_LIST_LIMIT ? (
        <p className="text-sm text-ink-muted">
          {m.paymentsLimitNote.replace("{n}", String(PAYMENT_LIST_LIMIT))}
        </p>
      ) : null}
    </div>
  );
}
