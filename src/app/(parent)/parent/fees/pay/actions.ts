"use server";
import { MockGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requirePermission } from "@/modules/identity-access/context";
import {
  confirmOnlinePayment,
  OnlinePaymentError,
  startOnlinePayment,
  startOverduePayment,
  type ConfirmResult,
  type StartedPayment,
} from "@/modules/parent-portal";

/**
 * Online fee payment actions (Phase 49). The services check the parent, the child, the fees permission and the invoice
 * again; the amount always comes from the server. Errors become fixed messages; nothing about the payment is logged.
 */
export type StartState =
  | { status: "ok"; payment: StartedPayment }
  | { status: "error"; message: string };
export type ConfirmState = ConfirmResult | { status: "error"; message: string };

const message = (error: unknown) => {
  if (error instanceof OnlinePaymentError) return error.message;
  console.error("online_payment_failed", (error as Error)?.name ?? "unknown");
  return new OnlinePaymentError("gateway").message;
};

export async function startOnlinePaymentAction(input: {
  studentId: string;
  invoiceId: string;
}): Promise<StartState> {
  const access = await requirePermission("portal.parent.access");
  try {
    return {
      status: "ok",
      payment: await startOnlinePayment(
        getDb(),
        access,
        await paymentGatewayFor(getDb(), access.tenantId),
        {
          studentId: String(input.studentId),
          invoiceId: String(input.invoiceId),
        },
      ),
    };
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}

/** Everything overdue in one program of a child, in one payment (Phase 94). */
export async function startOverduePaymentAction(input: {
  studentId: string;
  enrollmentId: string;
}): Promise<StartState> {
  const access = await requirePermission("portal.parent.access");
  try {
    return {
      status: "ok",
      payment: await startOverduePayment(
        getDb(),
        access,
        await paymentGatewayFor(getDb(), access.tenantId),
        {
          studentId: String(input.studentId),
          enrollmentId: String(input.enrollmentId),
        },
      ),
    };
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}

export async function confirmOnlinePaymentAction(input: {
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<ConfirmState> {
  const access = await requirePermission("portal.parent.access");
  try {
    return await confirmOnlinePayment(
      getDb(),
      access,
      await paymentGatewayFor(getDb(), access.tenantId),
      {
        orderId: String(input.orderId),
        paymentId: String(input.paymentId),
        signature: String(input.signature),
      },
    );
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}

/** Local and test only, with the mock gateway: stands in for the payer completing the gateway's window. */
export async function mockPayAction(orderId: string): Promise<ConfirmState> {
  const access = await requirePermission("portal.parent.access");
  const gateway = await paymentGatewayFor(getDb(), access.tenantId);
  if (
    !(gateway instanceof MockGateway) ||
    !["local", "test"].includes(getEnv().APP_ENV)
  )
    return { status: "error", message: new OnlinePaymentError("off").message };
  try {
    const paid = gateway.pay(String(orderId));
    return await confirmOnlinePayment(getDb(), access, gateway, paid);
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}
