import { Card } from "@/components/ui/card";
import { notFound } from "next/navigation";
import { PayOnline } from "@/components/parent/pay-online";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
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
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/parent/children/${child.studentId}`,
          label: m.back.replace("{student}", child.fullName),
        }}
        title={m.title}
        description={m.intro}
      />
      <Card>
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
          <dt className="font-medium">{m.invoiceLabel}</dt>
          <dd>
            {m.invoice
              .replace("{invoice}", invoice.invoiceNumber)
              .replace("{student}", child.fullName)}
          </dd>
          <dt className="font-medium">{m.amount}</dt>
          <dd className="num text-lg font-semibold">
            {formatPaise(invoice.outstandingPaise)}
          </dd>
        </dl>
        {gateway.kind === "off" ? (
          <Alert variant="info">{m.unavailable}</Alert>
        ) : invoice.outstandingPaise <= 0 ? (
          <Alert variant="info">{m.nothingDue}</Alert>
        ) : (
          <PayOnline
            amountPaise={invoice.outstandingPaise}
            instituteName={tenant.name}
            receiptHref={`/parent/children/${child.studentId}/receipts/`}
            start={startOnlinePaymentAction.bind(null, {
              studentId: child.studentId,
              invoiceId: invoice.invoiceId,
            })}
            confirm={confirmOnlinePaymentAction}
            mockPay={mockPayAction}
          />
        )}
      </Card>
    </div>
  );
}
