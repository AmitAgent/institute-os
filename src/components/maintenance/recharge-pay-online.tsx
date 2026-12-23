"use client";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";

const m = messages.maintenance.online;
const PLAN_MONTHS = [1, 3, 6, 12] as const;

type Started = {
  orderId: string;
  amountPaise: number;
  months: number;
  publicKey: string;
  gateway: "mock" | "razorpay";
  mode: "test" | "live";
};
export type RechargeStartState =
  { status: "ok"; payment: Started } | { status: "error"; message: string };
export type RechargeConfirmState =
  | { status: "paid"; endsOn: string }
  | { status: "processing" | "failed" | "review" }
  | { status: "error"; message: string };

type RazorpayResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type RazorpayCtor = new (options: Record<string, unknown>) => { open(): void };

function loadCheckout(): Promise<RazorpayCtor | null> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(w.Razorpay ?? null);
    script.onerror = () => resolve(null);
    document.body.appendChild(script);
  });
}

const fmtDay = (day: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/**
 * The owner's "Pay online" for the Institute OS recharge (ADR-0084). The server fixes the amount from the months; the
 * gateway's window takes the money; the server checks the payment with the gateway before adding the recharge.
 */
export function RechargePayOnline({
  priceOf,
  start,
  confirm,
  mockPay,
}: {
  /** Price in paise per plan, from the server. */
  priceOf: Record<number, number>;
  start: (months: number) => Promise<RechargeStartState>;
  confirm: (input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }) => Promise<RechargeConfirmState>;
  mockPay: (orderId: string) => Promise<RechargeConfirmState>;
}) {
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<Started | null>(null);
  const [result, setResult] = useState<
    RechargeConfirmState | { status: "cancelled" } | null
  >(null);

  async function begin(months: number) {
    setBusy(true);
    setResult(null);
    const s = await start(months);
    if (s.status === "error") {
      setResult(s);
      setBusy(false);
      return;
    }
    setStarted(s.payment);
    if (s.payment.gateway === "razorpay") {
      const Razorpay = await loadCheckout();
      if (!Razorpay) {
        setResult({ status: "failed" });
        setBusy(false);
        return;
      }
      new Razorpay({
        key: s.payment.publicKey,
        order_id: s.payment.orderId,
        amount: s.payment.amountPaise,
        currency: "INR",
        name: "Institute OS",
        description: `Recharge ${s.payment.months} month${s.payment.months === 1 ? "" : "s"}`,
        handler: async (r: RazorpayResponse) => {
          setResult(
            await confirm({
              orderId: r.razorpay_order_id,
              paymentId: r.razorpay_payment_id,
              signature: r.razorpay_signature,
            }),
          );
          setBusy(false);
        },
        modal: {
          ondismiss: () => {
            setResult({ status: "cancelled" });
            setBusy(false);
          },
        },
      }).open();
      return;
    }
    setBusy(false);
  }

  async function payMock() {
    if (!started) return;
    setBusy(true);
    setResult(await mockPay(started.orderId));
    setBusy(false);
  }

  const done = result?.status === "paid" || result?.status === "review";
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {started?.mode === "test" ? (
        <Alert variant="info">{m.testMode}</Alert>
      ) : null}
      {result?.status === "paid" ? (
        <Alert variant="success">
          {m.paid.replace("{date}", fmtDay(result.endsOn))}
        </Alert>
      ) : null}
      {result?.status === "processing" ? (
        <Alert variant="info">{m.processing}</Alert>
      ) : null}
      {result?.status === "review" ? (
        <Alert variant="info">{m.review}</Alert>
      ) : null}
      {result?.status === "failed" ? (
        <Alert variant="warning">{m.failed}</Alert>
      ) : null}
      {result?.status === "cancelled" ? (
        <Alert variant="info">{m.cancelled}</Alert>
      ) : null}
      {result?.status === "error" ? (
        <Alert variant="error">{result.message}</Alert>
      ) : null}
      {done ? null : started?.gateway === "mock" && result === null ? (
        <div>
          <Button type="button" onClick={payMock} disabled={busy}>
            {m.mockPay}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {PLAN_MONTHS.map((months) => (
            <Button
              key={months}
              type="button"
              variant="secondary"
              onClick={() => begin(months)}
              disabled={busy}
            >
              {m.pay
                .replace("{amount}", formatPaise(priceOf[months] ?? 0))
                .replace(
                  "{months}",
                  months === 1 ? "1 month" : `${months} months`,
                )}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
