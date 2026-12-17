"use client";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";

const m = messages.onlinePay;

type Started = {
  orderId: string;
  amountPaise: number;
  publicKey: string;
  gateway: "mock" | "razorpay";
  mode: "test" | "live";
  invoiceNumber: string;
  studentName: string;
};
type StartState =
  { status: "ok"; payment: Started } | { status: "error"; message: string };
type ConfirmState =
  | { status: "paid"; paymentId: string }
  | { status: "processing" | "failed" | "review" }
  | { status: "error"; message: string };

type RazorpayResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open(): void };
  }
}

function loadCheckout(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * The pay button (Phase 49). Asks the server to start (the server fixes the amount), opens the gateway's own window,
 * and sends back what the gateway returns for the server to check. Card and UPI details never touch this site.
 */
export function PayOnline({
  studentId,
  invoiceId,
  amountPaise,
  instituteName,
  receiptHref,
  start,
  confirm,
  mockPay,
}: {
  studentId: string;
  invoiceId: string;
  amountPaise: number;
  instituteName: string;
  /** The child's receipts path; the payment id is added to it. */
  receiptHref: string;
  start: (input: {
    studentId: string;
    invoiceId: string;
  }) => Promise<StartState>;
  confirm: (input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }) => Promise<ConfirmState>;
  mockPay: (orderId: string) => Promise<ConfirmState>;
}) {
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<Started | null>(null);
  const [result, setResult] = useState<
    ConfirmState | { status: "cancelled" } | null
  >(null);

  async function begin() {
    setBusy(true);
    setResult(null);
    const s = await start({ studentId, invoiceId });
    if (s.status === "error") {
      setResult(s);
      setBusy(false);
      return;
    }
    setStarted(s.payment);
    if (s.payment.gateway === "razorpay") {
      if (!(await loadCheckout()) || !window.Razorpay) {
        setResult({ status: "failed" });
        setBusy(false);
        return;
      }
      new window.Razorpay({
        key: s.payment.publicKey,
        order_id: s.payment.orderId,
        amount: s.payment.amountPaise,
        currency: "INR",
        name: instituteName,
        description: s.payment.invoiceNumber,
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

  const done =
    result?.status === "paid" ||
    result?.status === "processing" ||
    result?.status === "review";
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {started?.mode === "test" ? (
        <Alert variant="info">{m.testMode}</Alert>
      ) : null}
      {result?.status === "paid" ? (
        <Alert variant="success">
          {m.paid}{" "}
          <a href={`${receiptHref}${result.paymentId}`} className="underline">
            {m.openReceipt}
          </a>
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
      {!done ? (
        started?.gateway === "mock" ? (
          <div>
            <Button type="button" onClick={payMock} disabled={busy}>
              {m.mockPay}
            </Button>
          </div>
        ) : (
          <div>
            <Button type="button" onClick={begin} disabled={busy}>
              {busy
                ? m.starting
                : m.payNow.replace("{amount}", formatPaise(amountPaise))}
            </Button>
          </div>
        )
      ) : null}
    </div>
  );
}
