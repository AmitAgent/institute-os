import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { GetFilterForm } from "@/components/reporting/filter-form";
import { RequeueGatewayRefundForm } from "@/components/finance/gateway-refund-form";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { formatDay, formatPaise, reportToday } from "@/modules/finance";
import {
  listOnlineActivity,
  onlineSettlementReport,
} from "@/modules/finance/online";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requeueGatewayRefundAction } from "../money-actions";

export const dynamic = "force-dynamic";

const m = messages.onlineAdmin;
const when = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);

/**
 * Online payments (Phase 49, ADR-0057): attempts and their outcome, refunds through the gateway (with "send again"),
 * and the month's settlement reconciliation. `fees.read`; the reconciliation needs every branch.
 */
export default async function OnlinePaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const access = await requirePermission("fees.read");
  const db = getDb();
  const gateway = await paymentGatewayFor(db, access.tenantId);
  const today = await reportToday(db, access);
  const q = await searchParams;
  const month =
    typeof q.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)
      ? q.month
      : today.slice(0, 7);
  const activity = await listOnlineActivity(db, access);
  const recon =
    gateway.kind !== "off" && hasAllBranches(access)
      ? await onlineSettlementReport(db, access, gateway, month)
      : null;
  const canRequeue = can(access, "fees.refund_approve");
  return (
    <div className="flex max-w-5xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.intro}</p>
            {gateway.kind === "off" ? (
              <Alert variant="info">{m.off}</Alert>
            ) : gateway.mode === "test" ? (
              <Alert variant="info">{m.testMode}</Alert>
            ) : null}
          </div>
        }
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.intentsHeading}</h2>
        <Table
          caption={m.intentsHeading}
          headers={[
            m.colStudent,
            m.colInvoice,
            m.colAmount,
            m.colStatus,
            m.colWhen,
            m.colGateway,
          ]}
          emptyTitle={m.noIntents}
          rows={activity.intents.map((i) => [
            i.studentName,
            i.invoiceNumber,
            formatPaise(i.amountPaise),
            i.paymentId ? (
              <Link
                key="s"
                href={`/admin/fees/payments/${i.paymentId}`}
                className="underline"
              >
                {m.statuses[i.status]}
              </Link>
            ) : (
              `${m.statuses[i.status]}${i.lastFailureCode ? ` (${i.lastFailureCode})` : ""}`
            ),
            when(i.createdAt),
            <span key="g" className="num text-sm">
              {i.providerPaymentId ?? "—"}
              {i.mode === "test" ? " · test" : ""}
            </span>,
          ])}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{m.refundsHeading}</h2>
        <p className="text-sm text-ink-muted">{m.stuckHint}</p>
        <Table
          caption={m.refundsHeading}
          headers={[m.colStudent, m.colAmount, m.colStatus, m.colGateway, ""]}
          emptyTitle={m.noRefunds}
          rows={activity.refunds.map((r) => [
            <Link
              key="p"
              href={`/admin/fees/payments/${r.paymentId}`}
              className="underline"
            >
              {r.studentName}
            </Link>,
            formatPaise(r.amountPaise),
            `${m.refundStatuses[r.status as keyof typeof m.refundStatuses] ?? r.status}${r.lastErrorCode ? ` (${r.lastErrorCode})` : ""}`,
            <span key="g" className="num text-sm">
              {r.providerRefundId ?? "—"}
            </span>,
            canRequeue && (r.status === "failed" || r.status === "sending") ? (
              <RequeueGatewayRefundForm
                key="a"
                action={requeueGatewayRefundAction}
                refundId={r.refundId}
              />
            ) : (
              ""
            ),
          ])}
        />
      </section>

      {recon ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{m.reconHeading}</h2>
          <GetFilterForm
            selects={[]}
            inputs={[
              {
                name: "month",
                label: m.reconMonth,
                type: "month",
                value: month,
                max: today.slice(0, 7),
              },
            ]}
            submitLabel={m.reconShow}
          />
          {recon.gatewayError ? (
            <Alert variant="warning">
              {m.reconError.replace("{code}", recon.gatewayError)}
            </Alert>
          ) : null}
          <p>
            {m.reconTotals
              .replace("{received}", formatPaise(recon.totals.receivedPaise))
              .replace("{settled}", formatPaise(recon.totals.settledPaise))
              .replace("{fees}", formatPaise(recon.totals.feesPaise))
              .replace("{pending}", String(recon.totals.notSettled))
              .replace("{diff}", String(recon.totals.amountDifferences))}
          </p>
          {recon.unknownToUs > 0 ? (
            <Alert variant="warning">
              {fill(m.reconUnknown, { count: recon.unknownToUs })}
            </Alert>
          ) : null}
          <Table
            caption={m.reconHeading}
            headers={[
              m.colStudent,
              m.colReceived,
              m.colAmount,
              m.colGateway,
              m.colSettled,
              m.colFee,
            ]}
            emptyTitle={m.noIntents}
            rows={recon.rows.map((r) => [
              <Link
                key="p"
                href={`/admin/fees/payments/${r.paymentId}`}
                className="underline"
              >
                {r.studentName}
              </Link>,
              formatDay(r.receivedOn),
              `${formatPaise(r.amountPaise)}${r.reversed ? ` · ${m.reversed}` : ""}`,
              <span key="g" className="num text-sm">
                {r.providerPaymentId}
              </span>,
              r.settlement?.settledOn
                ? formatDay(r.settlement.settledOn)
                : m.notSettled,
              r.settlement
                ? formatPaise(r.settlement.feePaise + r.settlement.taxPaise)
                : "—",
            ])}
          />
        </section>
      ) : null}
    </div>
  );
}
