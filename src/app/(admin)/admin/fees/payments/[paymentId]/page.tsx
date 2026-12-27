import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AllocateForm,
  AllocateOldestFirstForm,
  ResendReceiptForm,
  ReverseForm,
} from "@/components/finance/payment-forms";
import { ReceiptDeliveries } from "@/components/finance/receipt-deliveries";
import { ReversedBadge } from "@/components/finance/payment-parts";
import { RefundForm } from "@/components/finance/money-forms";
import { RefundList } from "@/components/finance/money-parts";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatDay,
  formatPaise,
  formatPeriod,
  getPaymentRecord,
  getReceipt,
  listAllocationsForPayment,
  listFeeInvoicesForStudent,
  listRefundsForPayment,
  todayInInstitute,
  paiseToInput,
  paymentMethodLabel,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  latestReceiptJob,
  listPaymentDeliveries,
} from "@/modules/notifications/deliveries";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  allocateOldestFirstAction,
  allocatePaymentAction,
  reverseAllocationAction,
  resendReceiptAction,
  reversePaymentAction,
} from "../../payment-actions";
import {
  cancelRefundAction,
  decideRefundAction,
  requestRefundAction,
} from "../../money-actions";

const m = messages.fees;

export default async function PaymentPage({
  params,
}: {
  params: Promise<{ paymentId: string }>;
}) {
  const access = await requirePermission("fees.read");
  const tenant = await requireTenant();
  const timeZone = tenant.settings.timezone;
  const { paymentId } = await params;
  const db = getDb();
  const payment = await getPaymentRecord(db, access, paymentId);
  if (!payment) notFound();
  const canCollect = can(access, "fees.collect");
  const canManage = can(access, "fees.manage");
  const reversed = payment.reversal !== null;
  const allocations = await listAllocationsForPayment(db, access, payment.id);
  const receipt = await getReceipt(db, access, { paymentId: payment.id });
  const deliveries = await listPaymentDeliveries(db, access, payment.id);
  const receiptJob = await latestReceiptJob(db, access, payment.id);
  const refunds = await listRefundsForPayment(db, access, payment.id);
  const canRefund =
    can(access, "fees.refund") && !reversed && payment.unallocatedPaise > 0;
  const today = await todayInInstitute(db, access.tenantId);
  const canResend = can(access, "messages.resend") && !reversed && !!receipt;
  const canAllocate = canCollect && !reversed && payment.unallocatedPaise > 0;
  const open = canAllocate
    ? (await listFeeInvoicesForStudent(db, access, payment.studentId))
        .filter((invoice) => invoice.outstandingPaise > 0)
        .sort(
          (a, b) =>
            a.dueOn.localeCompare(b.dueOn) ||
            a.invoiceNumber.localeCompare(b.invoiceNumber),
        )
    : [];

  return (
    <div className="flex max-w-5xl flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/fees/payments", label: m.backToPayments }}
        title={m.paymentTitle.replace(
          "{amount}",
          formatPaise(payment.amountPaise),
        )}
        badge={reversed ? <ReversedBadge /> : null}
        actions={
          receipt ? (
            // A plain link: the route returns the PDF as a download, so no client code is needed.
            <a
              href={`/admin/fees/payments/${payment.id}/receipt`}
              className={buttonClass("primary")}
            >
              {m.downloadReceipt}
            </a>
          ) : null
        }
      />
      {payment.reversal ? (
        <Alert variant="info">
          {m.reversedNote
            .replace(
              "{date}",
              formatDate(payment.reversal.reversedAt, timeZone),
            )
            .replace("{name}", payment.reversal.reversedByName)
            .replace("{reason}", payment.reversal.reason)}
        </Alert>
      ) : null}

      <Card>
        {" "}
        <dl className="grid grid-cols-[minmax(7rem,14rem)_1fr] gap-x-4 gap-y-3 sm:gap-x-6">
          <dt className="font-medium">{m.studentLabel}</dt>
          <dd>
            <Link
              href={`/admin/students/${payment.studentId}`}
              className="underline"
            >
              {payment.studentName}
            </Link>
            {payment.admissionNumber ? ` (${payment.admissionNumber})` : ""}
          </dd>
          <dt className="font-medium">{m.programLabel}</dt>
          <dd>
            {payment.branchName} · {payment.programName} ·{" "}
            <Link
              href={`/admin/fees/accounts/${payment.feeAccountId}`}
              className="underline"
            >
              {m.openAccount}
            </Link>
          </dd>
          <dt className="font-medium">{m.amountPaidLabel}</dt>
          <dd className="num">{formatPaise(payment.amountPaise)}</dd>
          <dt className="font-medium">{m.colMethod}</dt>
          <dd>{paymentMethodLabel(payment.method)}</dd>
          <dt className="font-medium">{m.referenceLabel}</dt>
          <dd className="num">{payment.reference ?? m.noReference}</dd>
          <dt className="font-medium">{m.receivedLabel}</dt>
          <dd>{formatDay(payment.receivedOn)}</dd>
          <dt className="font-medium">{m.recordedLabel}</dt>
          <dd>
            {m.recordedValue
              .replace("{date}", formatDate(payment.createdAt, timeZone))
              .replace("{name}", payment.collectedByName)}
          </dd>
          {payment.note ? (
            <>
              <dt className="font-medium">{m.noteLabel}</dt>
              <dd>{payment.note}</dd>
            </>
          ) : null}
          <dt className="font-medium">{m.colAllocated}</dt>
          <dd className="num">{formatPaise(payment.allocatedPaise)}</dd>
          <dt className="font-medium">{m.unallocatedLabel}</dt>
          <dd className="num">{formatPaise(payment.unallocatedPaise)}</dd>
          {payment.refundedPaise > 0 ? (
            <>
              <dt className="font-medium">{messages.moneyOut.refunds}</dt>
              <dd className="num">{formatPaise(payment.refundedPaise)}</dd>
            </>
          ) : null}
        </dl>
      </Card>

      {refunds.length > 0 || canRefund ? (
        <Card id="refunds-heading" title={messages.moneyOut.refundsHeading}>
          <p className="text-ink-muted">{messages.moneyOut.refundsIntro}</p>
          <RefundList
            refunds={refunds}
            timeZone={timeZone}
            userId={access.userId}
            canDecide={can(access, "fees.refund_approve")}
            canRequest={can(access, "fees.refund")}
            decideAction={decideRefundAction}
            cancelAction={cancelRefundAction}
          />
          {canRefund ? (
            <>
              <p className="text-sm">
                {messages.moneyOut.refundable.replace(
                  "{amount}",
                  formatPaise(payment.unallocatedPaise),
                )}
              </p>
              <RefundForm
                action={requestRefundAction}
                paymentId={payment.id}
                today={today}
                online={payment.method === "online"}
              />
            </>
          ) : null}
        </Card>
      ) : null}

      {receipt ? (
        <Card id="receipt-heading" title={m.receiptHeading}>
          <p>
            {m.receiptNumberLabel}:{" "}
            <span className="num">{receipt.receiptNumber}</span>
          </p>
          {receipt.status === "void" ? (
            <Alert variant="info">{m.receiptVoid}</Alert>
          ) : null}
          <p className="text-sm text-ink-muted">{m.downloadReceiptHint}</p>
        </Card>
      ) : null}

      {receipt ? (
        <ReceiptDeliveries
          deliveries={deliveries}
          job={receiptJob}
          timeZone={timeZone}
          resend={
            canResend ? (
              <>
                <p className="text-sm text-ink-muted">
                  {messages.whatsapp.resendHint}
                </p>
                <ResendReceiptForm
                  action={resendReceiptAction}
                  paymentId={payment.id}
                />
              </>
            ) : null
          }
        />
      ) : null}

      <Card id="allocations-heading" title={m.allocationsHeading}>
        <Table
          caption={m.allocationsHeading}
          headers={[m.colNumber, m.colMonth, m.colAmount, m.colAllocationState]}
          emptyTitle={m.noAllocations}
          rows={allocations.map((row) => [
            <Link
              key="n"
              href={`/admin/fees/invoices/${row.invoiceId}`}
              className="inline-flex min-h-11 items-center num font-medium text-brand underline underline-offset-4"
            >
              {row.invoiceNumber}
            </Link>,
            formatPeriod(row.period),
            <span key="a" className="num whitespace-nowrap">
              {formatPaise(row.amountPaise)}
            </span>,
            row.reversal ? (
              <span key="s" className="flex flex-col gap-1">
                <span>{m.allocationReversed}</span>
                <span className="text-xs text-ink-muted">
                  {row.reversal.reason}
                </span>
              </span>
            ) : canManage && !reversed ? (
              <ReverseForm
                key="s"
                action={reverseAllocationAction}
                allocationId={row.id}
              />
            ) : (
              m.allocationLive
            ),
          ])}
        />
      </Card>

      {canCollect && !reversed ? (
        <Card id="allocate-heading" title={m.allocateHeading} className="gap-4">
          {payment.unallocatedPaise <= 0 ? (
            <p className="text-ink-muted">{m.nothingLeft}</p>
          ) : open.length === 0 ? (
            <p className="text-ink-muted">{m.noOpenInvoices}</p>
          ) : (
            <>
              <p className="text-sm text-ink-muted">{m.allocateIntro}</p>
              <AllocateOldestFirstForm
                action={allocateOldestFirstAction}
                paymentId={payment.id}
                idempotencyKey={randomUUID()}
              />
              <ul className="flex flex-col gap-4">
                {open.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex flex-col gap-2 rounded-card border border-line p-3"
                  >
                    <p className="text-sm">
                      <Link
                        href={`/admin/fees/invoices/${invoice.id}`}
                        className="num underline"
                      >
                        {invoice.invoiceNumber}
                      </Link>{" "}
                      · {invoice.programName} · {formatPeriod(invoice.period)} ·{" "}
                      {m.colOutstanding}:{" "}
                      <span className="num">
                        {formatPaise(invoice.outstandingPaise)}
                      </span>
                    </p>
                    <AllocateForm
                      action={allocatePaymentAction}
                      paymentId={payment.id}
                      invoiceId={invoice.id}
                      invoiceNumber={invoice.invoiceNumber}
                      idempotencyKey={randomUUID()}
                      suggested={paiseToInput(
                        Math.min(
                          invoice.outstandingPaise,
                          payment.unallocatedPaise,
                        ),
                      )}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      ) : null}

      {canManage && !reversed ? (
        <Card id="reverse-heading" title={m.reverseHeading}>
          <p className="text-sm text-ink-muted">{m.reverseIntro}</p>
          <ReverseForm action={reversePaymentAction} paymentId={payment.id} />
        </Card>
      ) : null}
    </div>
  );
}
