import { messages } from "@/lib/messages";
import type { AdjustmentView, RefundView } from "@/modules/finance";
import { formatDay } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import { formatDate } from "@/modules/students/format";
import {
  DecideRefundForm,
  ReasonButtonForm,
} from "@/components/finance/money-forms";
import type { FormAction } from "@/components/organisation/action-form";

const m = messages.moneyOut;

/** Refunds with their status and who asked and decided; the decide and withdraw buttons where allowed. */
export function RefundList({
  refunds,
  timeZone,
  userId,
  canDecide,
  canRequest,
  decideAction,
  cancelAction,
  showStudent = false,
}: {
  refunds: RefundView[];
  timeZone: string;
  userId: string;
  canDecide: boolean;
  canRequest: boolean;
  decideAction: FormAction;
  cancelAction: FormAction;
  showStudent?: boolean;
}) {
  if (refunds.length === 0) return <p>{m.noRefunds}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {refunds.map((r) => (
        <li
          key={r.id}
          className="flex flex-col gap-2 rounded-card border border-line p-3"
        >
          <p className="flex flex-wrap items-center gap-2">
            <span className="num font-medium">
              {formatPaise(r.amountPaise)}
            </span>
            <span>· {m.methods[r.method]}</span>
            {r.reference ? <span className="num">· {r.reference}</span> : null}
            <span>· {formatDay(r.paidOn)}</span>
            <span className="rounded-badge bg-sunken px-2 text-sm">
              {m.status[r.status]}
            </span>
          </p>
          {showStudent ? (
            <p className="text-sm">
              <a
                href={`/admin/fees/payments/${r.paymentId}`}
                className="underline"
              >
                {r.studentName}
              </a>
            </p>
          ) : null}
          <p className="text-sm text-ink-muted">
            {r.reason} — {r.requestedByName},{" "}
            {formatDate(r.createdAt, timeZone)}
          </p>
          {r.decidedByName && r.decidedAt ? (
            <p className="text-sm text-ink-muted">
              {m.status[r.status]}: {r.decidedByName},{" "}
              {formatDate(r.decidedAt, timeZone)}
              {r.decisionNote ? ` — ${r.decisionNote}` : ""}
            </p>
          ) : null}
          {r.status === "requested" &&
          canDecide &&
          r.requestedByUserId !== userId ? (
            <DecideRefundForm action={decideAction} refundId={r.id} />
          ) : null}
          {r.status === "requested" &&
          canRequest &&
          r.requestedByUserId === userId ? (
            <ReasonButtonForm
              action={cancelAction}
              hidden={{ refundId: r.id }}
              label={m.cancel}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Write-offs and corrections of an invoice, with the reverse button where allowed. */
export function AdjustmentList({
  adjustments,
  timeZone,
  canAdjust,
  reverseAction,
}: {
  adjustments: AdjustmentView[];
  timeZone: string;
  canAdjust: boolean;
  reverseAction: FormAction;
}) {
  if (adjustments.length === 0) return <p>{m.noAdjustments}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {adjustments.map((a) => (
        <li
          key={a.id}
          className="flex flex-col gap-2 rounded-card border border-line p-3"
        >
          <p className="flex flex-wrap items-center gap-2">
            <span
              className={a.reversal ? "num line-through" : "num font-medium"}
            >
              {formatPaise(a.amountPaise)}
            </span>
            <span>· {m.kinds[a.kind]}</span>
            {a.reversal ? (
              <span className="rounded-badge bg-sunken px-2 text-sm">
                {m.reversed}
              </span>
            ) : null}
          </p>
          <p className="text-sm text-ink-muted">
            {a.reason} — {a.createdByName}, {formatDate(a.createdAt, timeZone)}
          </p>
          {a.reversal ? (
            <p className="text-sm text-ink-muted">
              {m.reversed}: {a.reversal.byName},{" "}
              {formatDate(a.reversal.at, timeZone)} — {a.reversal.reason}
            </p>
          ) : canAdjust ? (
            <ReasonButtonForm
              action={reverseAction}
              hidden={{ adjustmentId: a.id }}
              label={m.reverseAdjustment}
              withReason
              variant="danger"
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
