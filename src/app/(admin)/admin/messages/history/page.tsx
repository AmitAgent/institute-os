import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { deliveryReason } from "@/components/finance/receipt-deliveries";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  listDeliveryHistory,
  listFailedJobs,
} from "@/modules/notifications/history";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.messageCentre;
const w = messages.whatsapp;

const resourceHref = (type: string, id: string) =>
  type === "payment"
    ? `/admin/fees/payments/${id}`
    : type === "fee_invoice"
      ? `/admin/fees/invoices/${id}`
      : null;

/** Delivery history (Phase 26B): messages to guardians with failures and retries; `messages.read`, branch-scoped. */
export default async function DeliveryHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const access = await requirePermission("messages.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const filter = (await searchParams).show === "problems" ? "problems" : "all";
  const db = getDb();
  const [rows, unsent] = await Promise.all([
    listDeliveryHistory(db, access, { filter }),
    listFailedJobs(db, access),
  ]);
  const tab = (value: "all" | "problems", label: string) => (
    <Link
      href={`/admin/messages/history${value === "problems" ? "?show=problems" : ""}`}
      aria-current={filter === value ? "page" : undefined}
      className={`inline-flex min-h-11 items-center rounded-control border px-4 ${filter === value ? "border-line-strong font-semibold" : "border-line underline"}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/messages", label: m.backToMessages }}
        title={m.historyTitle}
        description={m.historyIntro}
      />
      <nav className="flex flex-wrap gap-3" aria-label={m.historyTitle}>
        {tab("all", m.historyAll)}
        {tab("problems", m.historyProblems)}
      </nav>
      <Table
        caption={m.historyTitle}
        headers={[
          m.colWhen,
          m.colMessage,
          m.colGuardian,
          m.colStatus,
          m.colTries,
        ]}
        emptyTitle={m.historyEmpty}
        rows={rows.map((r) => {
          const href = resourceHref(r.resourceType, r.resourceId);
          return [
            formatDate(r.createdAt, timeZone),
            <span key="m" className="flex flex-col">
              <span>
                {m.events[r.event]} · {m.channels[r.channel]}
              </span>
              {href ? (
                <Link
                  href={href}
                  className="inline-flex min-h-11 items-center self-start text-sm font-medium text-brand underline underline-offset-4"
                >
                  {m.open}
                </Link>
              ) : null}
            </span>,
            r.guardianName,
            <span key="s" className="flex flex-col gap-1">
              <span>{w.status[r.status]}</span>
              {r.errorCode ? (
                <span className="text-xs text-ink-muted">
                  {deliveryReason(r.errorCode)}
                </span>
              ) : null}
              {r.status === "retry_scheduled" &&
              (r.jobStatus === "queued" || r.jobStatus === "running") ? (
                <span className="text-xs text-ink-muted">
                  {m.retryAt.replace(
                    "{date}",
                    formatDate(r.jobNextRunAt, timeZone),
                  )}
                </span>
              ) : null}
            </span>,
            String(r.attempts),
          ];
        })}
      />
      <section aria-labelledby="unsent-heading" className="flex flex-col gap-3">
        <h2 id="unsent-heading" className="text-lg font-semibold">
          {m.unsentHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.unsentIntro}</p>
        <Table
          caption={m.unsentHeading}
          headers={[m.colWhen, m.colMessage, m.colStatus]}
          emptyTitle={m.unsentEmpty}
          rows={unsent.map((j) => {
            const href = resourceHref(j.resourceType, j.resourceId);
            return [
              formatDate(j.finishedAt, timeZone),
              <span key="m" className="flex flex-col">
                <span>
                  {m.events[j.event]} · {m.channels[j.channel]}
                </span>
                {href ? (
                  <Link
                    href={href}
                    className="inline-flex min-h-11 items-center self-start text-sm font-medium text-brand underline underline-offset-4"
                  >
                    {m.open}
                  </Link>
                ) : null}
              </span>,
              deliveryReason(j.errorCode),
            ];
          })}
        />
      </section>
    </div>
  );
}
