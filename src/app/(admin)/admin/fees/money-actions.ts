"use server";
import { revalidatePath } from "next/cache";
import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  archiveExpenseCategory,
  cancelRefund,
  createExpenseCategory,
  decideRefund,
  recordAdjustment,
  recordExpense,
  requestRefund,
  reverseAdjustment,
  voidExpense,
} from "@/modules/finance";
import {
  requeueGatewayRefund,
  sendGatewayRefunds,
} from "@/modules/finance/online";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { feesFailureState } from "./failure";

/**
 * Refund, adjustment and expense actions (Phase 42). The permission first, then plain text from the form to the
 * services, which check branches, amounts and the database limits again. Nothing here logs.
 */
const m = messages.moneyOut;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const done = (message: string) => {
  revalidatePath("/admin/fees", "layout");
  return successState(message);
};

export async function requestRefundAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.refund");
  try {
    await requestRefund(getDb(), access, {
      paymentId: text(form, "paymentId"),
      amount: text(form, "amount"),
      method: text(form, "method") as "cash",
      reference: text(form, "reference"),
      paidOn: text(form, "paidOn"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.refundRequested);
}

export async function decideRefundAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.refund_approve");
  const refundId = text(form, "refundId");
  try {
    await decideRefund(getDb(), access, {
      refundId,
      decision: text(form, "decision") === "approve" ? "approve" : "reject",
      note: text(form, "note"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  // Phase 49: an approved online refund goes to the gateway now; the cron retries if this fails.
  await sendGatewayRefunds(
    getDb(),
    await paymentGatewayFor(getDb(), access.tenantId),
    {
      tenantId: access.tenantId,
      refundId,
      limit: 1,
    },
  ).catch(() => undefined);
  return done(m.decided);
}

/** Phase 49: put a failed (or checked, never-sent) gateway refund back in the queue, and try it now. */
export async function requeueGatewayRefundAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.refund_approve");
  const refundId = text(form, "refundId");
  try {
    await requeueGatewayRefund(getDb(), access, refundId);
  } catch (error) {
    return feesFailureState(error, form);
  }
  await sendGatewayRefunds(
    getDb(),
    await paymentGatewayFor(getDb(), access.tenantId),
    {
      tenantId: access.tenantId,
      refundId,
      limit: 1,
    },
  ).catch(() => undefined);
  return done(m.decided);
}

export async function cancelRefundAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.refund");
  try {
    await cancelRefund(getDb(), access, text(form, "refundId"));
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.decided);
}

export async function recordAdjustmentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.adjust");
  try {
    await recordAdjustment(getDb(), access, {
      invoiceId: text(form, "invoiceId"),
      kind: text(form, "kind") as "write_off",
      amount: text(form, "amount"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.adjusted);
}

export async function reverseAdjustmentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.adjust");
  try {
    await reverseAdjustment(getDb(), access, {
      adjustmentId: text(form, "adjustmentId"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.reversed);
}

export async function recordExpenseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("expenses.record");
  const file = form.get("bill");
  try {
    const bill =
      file instanceof File && file.size > 0
        ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
        : null;
    await recordExpense(
      getDb(),
      getStorage(),
      access,
      {
        idempotencyKey: text(form, "idempotencyKey"),
        branchId: text(form, "branchId"),
        categoryId: text(form, "categoryId"),
        amount: text(form, "amount"),
        method: text(form, "method") as "cash",
        reference: text(form, "reference"),
        paidOn: text(form, "paidOn"),
        paidBy: text(form, "paidBy"),
        payee: text(form, "payee"),
        note: text(form, "note"),
      },
      bill,
    );
  } catch (error) {
    form.delete("bill");
    return feesFailureState(error, form);
  }
  return done(m.saved);
}

export async function voidExpenseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("expenses.manage");
  try {
    await voidExpense(getDb(), access, {
      expenseId: text(form, "expenseId"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.voided);
}

export async function createCategoryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("expenses.manage");
  try {
    await createExpenseCategory(getDb(), access, text(form, "name"));
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.addCategory);
}

export async function archiveCategoryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("expenses.manage");
  try {
    await archiveExpenseCategory(getDb(), access, text(form, "categoryId"));
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.archiveCategory);
}
