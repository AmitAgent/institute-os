import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { GenerateInvoiceForm } from "@/components/finance/invoice-forms";
import { InvoicesTable } from "@/components/finance/invoice-parts";
import { RecordPaymentForm } from "@/components/finance/payment-forms";
import { PaymentsTable } from "@/components/finance/payment-parts";
import { ConcessionForm } from "@/components/finance/concession-forms";
import { ReasonButtonForm } from "@/components/finance/money-forms";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { Badge } from "@/components/ui/badge";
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
    <div className="flex max-w-5xl flex-col gap-stack">
      <PageHeader
        back={{
          href: `/admin/students/${account.studentId}`,
          label: account.studentName,
        }}
        title={m.accountTitle}
        badge={
          <Badge tone={active ? "success" : "neutral"}>
            {m.enrollmentLabel}:{" "}
            {ENROLLMENT_STATUS_LABELS[
              account.enrollmentStatus as keyof typeof ENROLLMENT_STATUS_LABELS
            ] ?? account.enrollmentStatus}
          </Badge>
        }
        description={m.accountFor
          .replace("{student}", account.studentName)
          .replace(
            "{program}",
            `${account.branchName} · ${account.programName}`,
          )}
      />

      <section
        aria-labelledby="balance-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="balance-heading" className="text-lg font-semibold">
          {m.balanceHeading}
        </h2>
        {balance ? (
          <StatGrid>
            <StatTile
              label={m.balanceLabel}
              value={formatPaise(balance.balancePaise)}
              tone={balance.balancePaise > 0 ? "danger" : "success"}
            />
            <StatTile
              label={m.invoicedLabel}
              value={formatPaise(balance.invoicedPaise)}
            />
            <StatTile
              label={m.allocatedLabel}
              value={formatPaise(balance.allocatedPaise)}
            />
          </StatGrid>
        ) : null}
        <p className="text-sm text-ink-muted">{m.balanceNote}</p>
      </section>

      {canCollect ? (
        <section
          aria-labelledby="record-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="record-heading" className="text-lg font-semibold">
            {m.recordHeading}
          </h2>
          <p className="text-sm text-ink-muted">{m.recordIntro}</p>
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
        <Card id="generate-heading" title={m.generateHeading}>
          {active ? (
            <>
              <p className="text-sm text-ink-muted">{m.generateIntro}</p>
              <GenerateInvoiceForm
                action={generateInvoiceAction}
                feeAccountId={account.id}
                currentPeriod={today.slice(0, 7)}
              />
            </>
          ) : (
            <Alert variant="info">{m.accountInactiveNote}</Alert>
          )}
        </Card>
      ) : null}

      <Card id="account-invoices-heading" title={m.accountInvoicesHeading}>
        <InvoicesTable invoices={invoices} showStudent={false} />
      </Card>

      <Card id="account-payments-heading" title={m.accountPaymentsHeading}>
        <p className="text-sm text-ink-muted">{m.accountPaymentsIntro}</p>
        <PaymentsTable payments={payments} showStudent={false} />
      </Card>
      <Card id="concessions-heading" title={cm.heading}>
        <p className="text-sm text-ink-muted">{cm.intro}</p>
        {concessions.length === 0 ? (
          <p>{cm.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {concessions.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-1 rounded-card border border-line p-3"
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
                  <Badge>{cm.statuses[c.status]}</Badge>
                </p>
                <p className="text-sm text-ink-muted">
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
      </Card>
    </div>
  );
}
