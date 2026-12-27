import Link from "next/link";
import { Badge, type Tone } from "@/components/ui/badge";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import {
  formatDay,
  formatPaise,
  formatPeriod,
  invoiceStatusLabel,
  type FeeInvoiceView,
} from "@/modules/finance";

const m = messages.fees;

const BADGE: Record<FeeInvoiceView["status"], Tone> = {
  unpaid: "warning",
  partly_paid: "info",
  paid: "success",
  cancelled: "neutral",
};

/** Status in words (never colour alone), plus "Overdue" when something is still owed after the due date. */
export function InvoiceStatusBadge({
  status,
  overdue,
}: {
  status: FeeInvoiceView["status"];
  overdue: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={BADGE[status]}>{invoiceStatusLabel(status)}</Badge>
      {overdue ? <Badge tone="danger">{m.overdue}</Badge> : null}
    </span>
  );
}

/** A list of invoices. `showStudent` adds the student and program columns (the institute-wide list). */
export function InvoicesTable({
  invoices,
  showStudent,
}: {
  invoices: FeeInvoiceView[];
  showStudent: boolean;
}) {
  const headers = [
    m.colNumber,
    ...(showStudent ? [m.colStudent, m.programLabel] : []),
    m.colMonth,
    m.colDue,
    m.colTotal,
    m.colOutstanding,
    m.colStatus,
  ];
  return (
    <Table
      caption={m.invoicesTitle}
      headers={headers}
      emptyTitle={m.noInvoices}
      rows={invoices.map((row) => [
        <Link
          key="n"
          href={`/admin/fees/invoices/${row.id}`}
          className="inline-flex min-h-11 items-center num font-medium text-brand underline underline-offset-4"
        >
          {row.invoiceNumber}
        </Link>,
        ...(showStudent
          ? [
              <span key="s">
                {row.studentName}
                {row.admissionNumber ? (
                  <span className="block text-xs text-ink-muted">
                    {row.admissionNumber}
                  </span>
                ) : null}
              </span>,
              `${row.branchName} · ${row.programName}`,
            ]
          : []),
        formatPeriod(row.period),
        <span key="d" className="whitespace-nowrap">
          {formatDay(row.dueOn)}
        </span>,
        <span key="t" className="num whitespace-nowrap">
          {formatPaise(row.totalPaise)}
        </span>,
        <span key="o" className="num whitespace-nowrap">
          {formatPaise(row.outstandingPaise)}
        </span>,
        <InvoiceStatusBadge
          key="st"
          status={row.status}
          overdue={row.overdue}
        />,
      ])}
    />
  );
}
