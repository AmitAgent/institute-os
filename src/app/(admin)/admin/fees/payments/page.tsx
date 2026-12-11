import Link from "next/link";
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
      <Link
        href="/admin/fees"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToFees}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.paymentsTitle}</h1>
        <p className="text-slate-700">{m.paymentsIntro}</p>
      </div>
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
            className="text-sm font-medium text-slate-900"
          >
            {m.filterMethod}
          </label>
          <select
            id="payment-method"
            name="method"
            defaultValue={method}
            className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
          >
            <option value="">{m.anyMethod}</option>
            {paymentMethodOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-slate-500 px-4 font-medium text-slate-900 hover:bg-slate-50"
        >
          {m.filter}
        </button>
      </form>
      <PaymentsTable payments={payments} showStudent />
      {payments.length >= PAYMENT_LIST_LIMIT ? (
        <p className="text-sm text-slate-700">
          {m.paymentsLimitNote.replace("{n}", String(PAYMENT_LIST_LIMIT))}
        </p>
      ) : null}
    </div>
  );
}
