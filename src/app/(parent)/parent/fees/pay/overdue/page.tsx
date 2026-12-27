import { notFound } from "next/navigation";
import { PayOnline } from "@/components/parent/pay-online";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPeriod } from "@/modules/finance/format";
import { addPaise, formatPaise } from "@/modules/finance/money";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChild, getMyChildFees } from "@/modules/parent-portal";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requireTenant } from "@/modules/tenancy/current";
import {
  confirmOnlinePaymentAction,
  mockPayAction,
  startOverduePaymentAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.onlinePay;

/**
 * Paying everything overdue in one program at once (Phase 94, ADR-0057). The list is what the server found; it works
 * out the invoices and the amount again when the payment starts.
 */
export default async function PayOverduePage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; enrollment?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { student, enrollment } = await searchParams;
  const db = getDb();
  const child = student ? await getMyChild(db, access, student) : null;
  if (!child) notFound();
  const fees = await getMyChildFees(db, access, child.studentId);
  const account = fees?.enrollments.find((e) => e.enrollmentId === enrollment);
  if (!account) notFound();
  const tenant = await requireTenant();
  const gateway = await paymentGatewayFor(db, access.tenantId);
  const total = addPaise(
    ...account.overdueInvoices.map((i) => i.outstandingPaise),
  );
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/parent/children/${child.studentId}`,
          label: m.back.replace("{student}", child.fullName),
        }}
        title={m.overdueTitle}
        description={m.overdueIntro}
      />
      {total === 0 ? (
        <Alert variant="info">{m.nothingOverdue}</Alert>
      ) : (
        <Card title={`${account.branchName} · ${account.programName}`}>
          <dl className="flex flex-col divide-y divide-line">
            {account.overdueInvoices.map((i) => (
              <div
                key={i.invoiceId}
                className="flex items-baseline justify-between gap-3 py-2"
              >
                <dt>
                  {formatPeriod(i.period)}{" "}
                  <span className="text-sm text-ink-muted">
                    · {i.invoiceNumber}
                  </span>
                </dt>
                <dd className="num">{formatPaise(i.outstandingPaise)}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 py-2 font-semibold">
              <dt>{m.overdueTotal}</dt>
              <dd className="num text-lg">{formatPaise(total)}</dd>
            </div>
          </dl>
          {gateway.kind === "off" ? (
            <Alert variant="info">{m.unavailable}</Alert>
          ) : (
            <PayOnline
              amountPaise={total}
              instituteName={tenant.name}
              receiptHref={`/parent/children/${child.studentId}/receipts/`}
              start={startOverduePaymentAction.bind(null, {
                studentId: child.studentId,
                enrollmentId: account.enrollmentId,
              })}
              confirm={confirmOnlinePaymentAction}
              mockPay={mockPayAction}
            />
          )}
        </Card>
      )}
    </div>
  );
}
