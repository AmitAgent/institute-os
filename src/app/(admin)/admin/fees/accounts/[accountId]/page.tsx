import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GenerateInvoiceForm } from "@/components/finance/invoice-forms";
import { InvoicesTable } from "@/components/finance/invoice-parts";
import { RecordPaymentForm } from "@/components/finance/payment-forms";
import { PaymentsTable } from "@/components/finance/payment-parts";
import { ConcessionForm } from "@/components/finance/concession-forms";
import { ReasonButtonForm } from "@/components/finance/money-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { prefillAmount, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import {
  formatPaise,
  getFeeAccount,
  getFeeAccountBalance,
  canProposeConcession,
  listConcessionsForAccount,
  listConcessionTypes,
  listFeeHeads,
  listFeeInvoicesForAccount,
  listPaymentRecords,
  paymentMethodOptions,
  todayInInstitute,
} from "@/modules/finance";
import { ENROLLMENT_STATUS_LABELS } from "@/modules/admissions/application-format";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { generateInvoiceAction } from "../../invoice-actions";
import { recordPaymentAction } from "../../payment-actions";
import {
  endConcessionAction,
  proposeConcessionAction,
} from "../../concession-actions";

const m = messages.fees;

export default async function FeeAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountId: string }>;
  searchParams: SearchParams;
}) {
  const prefilledAmount = prefillAmount(await searchParams, "amount");
  const access = await requirePermission("fees.read");
  const { accountId } = await params;
  const db = getDb();
  const account = await getFeeAccount(db, access, accountId);
  if (!account) notFound();
  const [balance, invoices, payments, today] = await Promise.all([
    getFeeAccountBalance(db, access, account.id),
    listFeeInvoicesForAccount(db, access, account.id),
    listPaymentRecords(db, access, { feeAccountId: account.id }),
    todayInInstitute(db, access.tenantId),
  ]);
  const [concessions, concessionTypes, heads] = await Promise.all([
    listConcessionsForAccount(db, access, account.id),
    listConcessionTypes(db, access),
    listFeeHeads(db, access),
  ]);
  const canConcede = canProposeConcession(access);
  const cm = messages.concessions;
  const canManage = can(access, "fees.manage");
  const canCollect = can(access, "fees.collect");
  const active = account.enrollmentStatus === "active";

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href={`/admin/students/${account.studentId}`}
        className="inline-flex min-h-11 items-center underline"
      >
        {account.studentName}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.accountTitle}</h1>
        <p className="text-slate-700">
          {m.accountFor
            .replace("{student}", account.studentName)
            .replace(
              "{program}",
              `${account.branchName} · ${account.programName}`,
            )}
        </p>
        <p className="text-sm text-slate-700">
          {m.enrollmentLabel}:{" "}
          {ENROLLMENT_STATUS_LABELS[
            account.enrollmentStatus as keyof typeof ENROLLMENT_STATUS_LABELS
          ] ?? account.enrollmentStatus}
        </p>
      </div>

      <section
        aria-labelledby="balance-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="balance-heading" className="text-lg font-semibold">
          {m.balanceHeading}
        </h2>
        {balance ? (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
            <dt className="font-medium">{m.invoicedLabel}</dt>
            <dd className="font-mono">{formatPaise(balance.invoicedPaise)}</dd>
            <dt className="font-medium">{m.allocatedLabel}</dt>
            <dd className="font-mono">{formatPaise(balance.allocatedPaise)}</dd>
            <dt className="font-medium">{m.balanceLabel}</dt>
            <dd className="font-mono text-lg font-semibold">
              {formatPaise(balance.balancePaise)}
            </dd>
          </dl>
        ) : null}
        <p className="text-sm text-slate-700">{m.balanceNote}</p>
      </section>

      {canCollect ? (
        <section
          aria-labelledby="record-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="record-heading" className="text-lg font-semibold">
            {m.recordHeading}
          </h2>
          <p className="text-sm text-slate-700">{m.recordIntro}</p>
          <RecordPaymentForm
            action={recordPaymentAction}
            feeAccountId={account.id}
            idempotencyKey={randomUUID()}
            methods={paymentMethodOptions}
            today={today}
            amount={prefilledAmount}
          />
        </section>
      ) : null}

      {canManage ? (
        <section
          aria-labelledby="generate-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="generate-heading" className="text-lg font-semibold">
            {m.generateHeading}
          </h2>
          {active ? (
            <>
              <p className="text-sm text-slate-700">{m.generateIntro}</p>
              <GenerateInvoiceForm
                action={generateInvoiceAction}
                feeAccountId={account.id}
                currentPeriod={today.slice(0, 7)}
              />
            </>
          ) : (
            <Alert variant="info">{m.accountInactiveNote}</Alert>
          )}
        </section>
      ) : null}

      <section
        aria-labelledby="account-invoices-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="account-invoices-heading" className="text-lg font-semibold">
          {m.accountInvoicesHeading}
        </h2>
        <InvoicesTable invoices={invoices} showStudent={false} />
      </section>

      <section
        aria-labelledby="account-payments-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="account-payments-heading" className="text-lg font-semibold">
          {m.accountPaymentsHeading}
        </h2>
        <p className="text-sm text-slate-700">{m.accountPaymentsIntro}</p>
        <PaymentsTable payments={payments} showStudent={false} />
      </section>
      <section
        aria-labelledby="concessions-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="concessions-heading" className="text-lg font-semibold">
          {cm.heading}
        </h2>
        <p className="text-sm text-slate-700">{cm.intro}</p>
        {concessions.length === 0 ? (
          <p>{cm.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {concessions.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-1 rounded-md border border-slate-300 p-3"
              >
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {c.typeName} · {c.feeHeadName} ·{" "}
                    {c.basis === "percent"
                      ? `${(c.percentBp ?? 0) / 100}%`
                      : formatPaise(c.amountPaise ?? 0)}
                  </span>
                  <span>
                    {c.fromMonth} – {c.toMonth ?? cm.untilEnded}
                  </span>
                  <span className="rounded bg-slate-100 px-2 text-sm">
                    {cm.statuses[c.status]}
                  </span>
                </p>
                <p className="text-sm text-slate-700">
                  {c.reason} — {c.proposedByName}
                  {c.decidedByName ? ` · ${c.decidedByName}` : ""}
                  {c.ended ? ` · ${c.ended.byName}: ${c.ended.reason}` : ""}
                </p>
                {c.status === "approved" && canConcede ? (
                  <ReasonButtonForm
                    action={endConcessionAction}
                    hidden={{ concessionId: c.id }}
                    label={cm.end}
                    withReason
                    variant="danger"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canConcede && active ? (
          concessionTypes.length === 0 ? (
            <p>{cm.noTypes}</p>
          ) : (
            <ConcessionForm
              action={proposeConcessionAction}
              feeAccountId={account.id}
              types={concessionTypes.map((t) => ({
                value: t.id,
                label: t.name,
              }))}
              heads={heads
                .filter((h) => !h.archivedAt)
                .map((h) => ({ value: h.id, label: h.name }))}
              month={today.slice(0, 7)}
            />
          )
        ) : null}
      </section>
    </div>
  );
}
