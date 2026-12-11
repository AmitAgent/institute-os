import Link from "next/link";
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

const BADGE: Record<FeeInvoiceView["status"], string> = {
  unpaid: "border-amber-700 bg-amber-50 text-amber-950",
  partly_paid: "border-sky-700 bg-sky-50 text-sky-950",
  paid: "border-green-700 bg-green-50 text-green-950",
  cancelled: "border-slate-500 bg-slate-100 text-slate-800",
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
      <span
        className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${BADGE[status]}`}
      >
        {invoiceStatusLabel(status)}
      </span>
      {overdue ? (
        <span className="inline-block rounded-full border border-red-700 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-900">
          {m.overdue}
        </span>
      ) : null}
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
          className="inline-flex min-h-11 items-center font-mono underline"
        >
          {row.invoiceNumber}
        </Link>,
        ...(showStudent
          ? [
              <span key="s">
                {row.studentName}
                {row.admissionNumber ? (
                  <span className="block text-xs text-slate-700">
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
        <span key="t" className="font-mono whitespace-nowrap">
          {formatPaise(row.totalPaise)}
        </span>,
        <span key="o" className="font-mono whitespace-nowrap">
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
