"use server";
import { getMaintenanceGateway, MockGateway } from "@/integrations/payments";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { requirePermission } from "@/modules/identity-access/context";
import {
  confirmRechargePayment,
  RechargePaymentError,
  startRechargePayment,
} from "@/modules/maintenance/online";
import type {
  RechargeConfirmState,
  RechargeStartState,
} from "@/components/maintenance/recharge-pay-online";

/**
 * Online recharge payment (ADR-0084). The service checks the permission again and fixes the amount; errors become
 * fixed messages and nothing about the payment is logged.
 */
const message = (error: unknown) => {
  if (error instanceof RechargePaymentError) return error.message;
  console.error("recharge_payment_failed", (error as Error)?.name ?? "unknown");
  return new RechargePaymentError("gateway").message;
};

export async function startRechargeAction(
  months: number,
): Promise<RechargeStartState> {
  const access = await requirePermission("maintenance.view");
  try {
    return {
      status: "ok",
      payment: await startRechargePayment(
        getDb(),
        access,
        getMaintenanceGateway(),
        {
          months: Number(months),
        },
      ),
    };
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}

export async function confirmRechargeAction(input: {
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<RechargeConfirmState> {
  const access = await requirePermission("maintenance.view");
  try {
    return await confirmRechargePayment(
      getDb(),
      access,
      getMaintenanceGateway(),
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

/** Local and test only, with the mock gateway: stands in for the owner completing the payment window. */
export async function mockRechargeAction(
  orderId: string,
): Promise<RechargeConfirmState> {
  const access = await requirePermission("maintenance.view");
  const gateway = getMaintenanceGateway();
  if (
    !(gateway instanceof MockGateway) ||
    !["local", "test"].includes(getEnv().APP_ENV)
  )
    return {
      status: "error",
      message: new RechargePaymentError("off").message,
    };
  try {
    return await confirmRechargePayment(
      getDb(),
      access,
      gateway,
      gateway.pay(String(orderId)),
    );
  } catch (error) {
    return { status: "error", message: message(error) };
  }
}
