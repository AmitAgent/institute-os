import Link from "next/link";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import {
  formatDay,
  formatPaise,
  paymentMethodLabel,
  type PaymentView,
} from "@/modules/finance";

const m = messages.fees;

export function ReversedBadge() {
  return (
    <span className="inline-block rounded-full border border-slate-500 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
      {m.reversedBadge}
    </span>
  );
}

/** A list of payments. `showStudent` adds the student and program columns (the institute-wide list). */
export function PaymentsTable({
  payments,
  showStudent,
}: {
  payments: PaymentView[];
  showStudent: boolean;
}) {
  return (
    <Table
      caption={m.paymentsTitle}
      headers={[
        m.colReceived,
        ...(showStudent ? [m.colStudent, m.programLabel] : []),
        m.colMethod,
        m.colAmount,
        m.colAllocated,
        m.colAdvance,
        m.colPayment,
      ]}
      emptyTitle={m.noPayments}
      rows={payments.map((row) => [
        <span key="d" className="whitespace-nowrap">
          {formatDay(row.receivedOn)}
        </span>,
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
        <span key="m">
          {paymentMethodLabel(row.method)}
          {row.reference ? (
            <span className="block font-mono text-xs text-slate-700">
              {row.reference}
            </span>
          ) : null}
        </span>,
        <span key="a" className="font-mono whitespace-nowrap">
          {formatPaise(row.amountPaise)}
        </span>,
        <span key="al" className="font-mono whitespace-nowrap">
          {formatPaise(row.allocatedPaise)}
        </span>,
        <span key="ad" className="font-mono whitespace-nowrap">
          {formatPaise(row.unallocatedPaise)}
        </span>,
        <span key="o" className="inline-flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/fees/payments/${row.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only">
              {" "}
              {formatPaise(row.amountPaise)} {formatDay(row.receivedOn)}
            </span>
          </Link>
          {row.reversal ? <ReversedBadge /> : null}
        </span>,
      ])}
    />
  );
}
