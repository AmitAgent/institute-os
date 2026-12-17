import Link from "next/link";
import { notFound } from "next/navigation";
import { CancelInvoiceForm } from "@/components/finance/invoice-forms";
import { InvoiceStatusBadge } from "@/components/finance/invoice-parts";
import { AdjustmentForm } from "@/components/finance/money-forms";
import { AdjustmentList } from "@/components/finance/money-parts";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatDay,
  formatPaise,
  formatPeriod,
  getFeeInvoice,
  listAdjustments,
  listAllocationsForInvoice,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { cancelInvoiceAction } from "../../invoice-actions";
import {
  recordAdjustmentAction,
  reverseAdjustmentAction,
} from "../../money-actions";

const m = messages.fees;

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const access = await requirePermission("fees.read");
  const tenant = await requireTenant();
  const timeZone = tenant.settings.timezone;
  const { invoiceId } = await params;
  const invoice = await getFeeInvoice(getDb(), access, invoiceId);
  if (!invoice) notFound();
  const canManage = can(access, "fees.manage");
  const allocations = await listAllocationsForInvoice(
    getDb(),
    access,
    invoice.id,
  );
  const adjustments = await listAdjustments(getDb(), access, [invoice.id]);
  const canAdjust = can(access, "fees.adjust");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/fees/invoices"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToInvoices}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">
          {m.invoiceTitle.replace("{number}", invoice.invoiceNumber)}
        </h1>
        <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
      </div>
      {invoice.cancellation ? (
        <Alert variant="info">
          {m.cancelledNote
            .replace(
              "{date}",
              formatDate(invoice.cancellation.cancelledAt, timeZone),
            )
            .replace("{name}", invoice.cancellation.cancelledByName)
            .replace("{reason}", invoice.cancellation.reason)}
        </Alert>
      ) : null}
      {invoice.revision > 0 ? (
        <p className="text-sm text-slate-700">
          {m.revisionNote.replace("{n}", String(invoice.revision))}
        </p>
      ) : null}

      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
        <dt className="font-medium">{m.studentLabel}</dt>
        <dd>
          <Link
            href={`/admin/students/${invoice.studentId}`}
            className="underline"
          >
            {invoice.studentName}
          </Link>
          {invoice.admissionNumber ? ` (${invoice.admissionNumber})` : ""}
        </dd>
        <dt className="font-medium">{m.programLabel}</dt>
        <dd>
          {invoice.branchName} · {invoice.programName} ·{" "}
          <Link
            href={`/admin/fees/accounts/${invoice.feeAccountId}`}
            className="underline"
          >
            {m.openAccount}
          </Link>
        </dd>
        <dt className="font-medium">{m.periodLabel}</dt>
        <dd>{formatPeriod(invoice.period)}</dd>
        <dt className="font-medium">{m.dueLabel}</dt>
        <dd>{formatDay(invoice.dueOn)}</dd>
        <dt className="font-medium">{m.issuedLabel}</dt>
        <dd>{formatDate(invoice.createdAt, timeZone)}</dd>
        <dt className="font-medium">{m.totalLabel}</dt>
        <dd className="font-mono">{formatPaise(invoice.totalPaise)}</dd>
        <dt className="font-medium">{m.allocatedLabel}</dt>
        <dd className="font-mono">{formatPaise(invoice.allocatedPaise)}</dd>
        {invoice.adjustedPaise > 0 ? (
          <>
            <dt className="font-medium">{messages.moneyOut.adjustments}</dt>
            <dd className="font-mono">{formatPaise(invoice.adjustedPaise)}</dd>
          </>
        ) : null}
        <dt className="font-medium">{m.outstandingLabel}</dt>
        <dd className="font-mono">{formatPaise(invoice.outstandingPaise)}</dd>
      </dl>

      {adjustments.length > 0 ||
      (canAdjust && !invoice.cancellation && invoice.outstandingPaise > 0) ? (
        <section
          aria-labelledby="adjustments-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="adjustments-heading" className="text-xl font-semibold">
            {messages.moneyOut.adjustmentsHeading}
          </h2>
          <p className="text-slate-700">{messages.moneyOut.adjustmentsIntro}</p>
          <AdjustmentList
            adjustments={adjustments}
            timeZone={timeZone}
            canAdjust={canAdjust}
            reverseAction={reverseAdjustmentAction}
          />
          {canAdjust &&
          !invoice.cancellation &&
          invoice.outstandingPaise > 0 ? (
            <AdjustmentForm
              action={recordAdjustmentAction}
              invoiceId={invoice.id}
            />
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="items-heading" className="flex flex-col gap-3">
        <h2 id="items-heading" className="text-lg font-semibold">
          {m.itemsHeading}
        </h2>
        <Table
          caption={m.itemsHeading}
          headers={[m.colItem, m.colDue, m.colAmount]}
          rows={invoice.items.map((line) => [
            line.kind === "concession" ? (
              <span key="c" className="text-emerald-800">
                {line.description}
              </span>
            ) : (
              line.description
            ),
            <span key="d" className="whitespace-nowrap">
              {formatDay(line.dueOn)}
            </span>,
            <span key="a" className="font-mono whitespace-nowrap">
              {formatPaise(line.amountPaise)}
            </span>,
          ])}
        />
      </section>

      <section
        aria-labelledby="applied-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="applied-heading" className="text-lg font-semibold">
          {m.paymentsAppliedHeading}
        </h2>
        <Table
          caption={m.paymentsAppliedHeading}
          headers={[m.colPayment, m.colAmount, m.colAllocationState]}
          emptyTitle={m.noAllocations}
          rows={allocations.map((row) => [
            <Link
              key="p"
              href={`/admin/fees/payments/${row.paymentId}`}
              className="inline-flex min-h-11 items-center underline"
            >
              {formatDate(row.createdAt, timeZone)}
            </Link>,
            <span key="a" className="font-mono whitespace-nowrap">
              {formatPaise(row.amountPaise)}
            </span>,
            row.reversal ? m.allocationReversed : m.allocationLive,
          ])}
        />
      </section>

      {canManage && invoice.status !== "cancelled" ? (
        <section
          aria-labelledby="cancel-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="cancel-heading" className="text-lg font-semibold">
            {m.cancelHeading}
          </h2>
          <p className="text-sm text-slate-700">{m.cancelIntro}</p>
          <CancelInvoiceForm
            action={cancelInvoiceAction}
            invoiceId={invoice.id}
          />
        </section>
      ) : null}
    </div>
  );
}
