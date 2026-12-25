import Link from "next/link";
import { notFound } from "next/navigation";
import { PayOnline } from "@/components/parent/pay-online";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChildFees, getMyChild } from "@/modules/parent-portal";
import { requireTenant } from "@/modules/tenancy/current";
import {
  confirmOnlinePaymentAction,
  mockPayAction,
  startOnlinePaymentAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.onlinePay;

/**
 * Paying one invoice online (Phase 49, ADR-0057). Shown only for a child this parent may see with fees; the amount
 * shown is what the invoice still owes, and the server works it out again when the payment starts.
 */
export default async function PayInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ invoiceId: string }>;
  searchParams: Promise<{ student?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { invoiceId } = await params;
  const { student } = await searchParams;
  const db = getDb();
  const child = student ? await getMyChild(db, access, student) : null;
  if (!child) notFound();
  const fees = await getMyChildFees(db, access, child.studentId);
  const invoice = fees?.enrollments
    .flatMap((e) => e.invoices)
    .find((i) => i.invoiceId === invoiceId);
  if (!invoice) notFound();
  const tenant = await requireTenant();
  const gateway = await paymentGatewayFor(db, access.tenantId);
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={`/parent/children/${child.studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back.replace("{student}", child.fullName)}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
        <dt className="font-medium">{m.invoiceLabel}</dt>
        <dd>
          {m.invoice
            .replace("{invoice}", invoice.invoiceNumber)
            .replace("{student}", child.fullName)}
        </dd>
        <dt className="font-medium">{m.amount}</dt>
        <dd className="font-mono font-semibold">
          {formatPaise(invoice.outstandingPaise)}
        </dd>
      </dl>
      {gateway.kind === "off" ? (
        <Alert variant="info">{m.unavailable}</Alert>
      ) : invoice.outstandingPaise <= 0 ? (
        <Alert variant="info">{m.nothingDue}</Alert>
      ) : (
        <PayOnline
          studentId={child.studentId}
          invoiceId={invoice.invoiceId}
          amountPaise={invoice.outstandingPaise}
          instituteName={tenant.name}
          receiptHref={`/parent/children/${child.studentId}/receipts/`}
          start={startOnlinePaymentAction}
          confirm={confirmOnlinePaymentAction}
          mockPay={mockPayAction}
        />
      )}
    </div>
  );
}
