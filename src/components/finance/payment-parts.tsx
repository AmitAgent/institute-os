import Link from "next/link";
import { Badge } from "@/components/ui/badge";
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
  return <Badge>{m.reversedBadge}</Badge>;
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
                  <span className="block text-xs text-ink-muted">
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
            <span className="block num text-xs text-ink-muted">
              {row.reference}
            </span>
          ) : null}
        </span>,
        <span key="a" className="num whitespace-nowrap">
          {formatPaise(row.amountPaise)}
        </span>,
        <span key="al" className="num whitespace-nowrap">
          {formatPaise(row.allocatedPaise)}
        </span>,
        <span key="ad" className="num whitespace-nowrap">
          {formatPaise(row.unallocatedPaise)}
        </span>,
        <span key="o" className="inline-flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/fees/payments/${row.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
