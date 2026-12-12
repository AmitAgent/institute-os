import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import type { PaymentDelivery } from "@/modules/notifications/deliveries";
import { formatDate } from "@/modules/students/format";

const w = messages.whatsapp;

/** A delivery or job error code in plain words. Unknown provider codes are shown as the code itself. */
export function deliveryReason(code: string | null): string {
  if (!code) return "";
  const known = w.reasons as Record<string, string>;
  return known[code] ?? w.reasons.unknown.replace("{code}", code);
}

/**
 * The receipt's WhatsApp messages on the payment page (Phase 25B.2): one row per guardian per send, with the state the
 * provider last reported. Names only: never the phone number.
 */
export function ReceiptDeliveries({
  deliveries,
  job,
  timeZone,
  resend,
}: {
  deliveries: PaymentDelivery[];
  job: { status: string; lastErrorCode: string | null } | null;
  timeZone: string;
  resend: ReactNode;
}) {
  return (
    <section
      aria-labelledby="whatsapp-heading"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="whatsapp-heading" className="text-lg font-semibold">
        {w.heading}
      </h2>
      <p className="text-sm text-slate-700">{w.intro}</p>
      {job && (job.status === "queued" || job.status === "running") ? (
        <Alert variant="info">{w.jobWaiting}</Alert>
      ) : null}
      {job?.status === "failed" && job.lastErrorCode ? (
        <Alert variant="warning">
          {w.jobFailed.replace("{reason}", deliveryReason(job.lastErrorCode))}
        </Alert>
      ) : null}
      <Table
        caption={w.heading}
        headers={[w.colGuardian, w.colStatus, w.colWhen, w.colAttempts]}
        emptyTitle={w.none}
        rows={deliveries.map((d) => {
          const when =
            d.failedAt ?? d.readAt ?? d.deliveredAt ?? d.sentAt ?? d.createdAt;
          return [
            <span key="g">
              {d.guardianName}
              {d.resend ? (
                <span className="ml-2 text-xs text-slate-600">
                  ({w.resendTag})
                </span>
              ) : null}
            </span>,
            <span key="s" className="flex flex-col gap-1">
              <span>{w.status[d.status]}</span>
              {d.errorCode ? (
                <span className="text-xs text-slate-700">
                  {deliveryReason(d.errorCode)}
                </span>
              ) : null}
            </span>,
            formatDate(when, timeZone),
            String(d.attempts),
          ];
        })}
      />
      {resend}
    </section>
  );
}
