"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  allocatePayment,
  allocatePaymentOldestFirst,
  recordPayment,
  reversePayment,
  reversePaymentAllocation,
} from "@/modules/finance";
import {
  ResendRefusedError,
  resendReceipt,
} from "@/modules/notifications/deliveries";
import { feesFailureState } from "./failure";

/**
 * Payment actions (Phase 17B.2). Thin on purpose: the permission first (`fees.collect` to record and allocate,
 * `fees.manage` to reverse), then plain text from the form to the services, which check the permission, the branch
 * and every amount again inside a locked transaction. The idempotency key in each form was put there by the server
 * when it rendered the page; a repeated submission is answered from the stored rows. The institute, branch, student
 * and collector never come from the form. Nothing here logs.
 */
const m = messages.fees;

export async function recordPaymentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.collect");
  let paymentId: string;
  try {
    ({ paymentId } = await recordPayment(getDb(), access, {
      feeAccountId: formText(form, "feeAccountId") ?? "",
      idempotencyKey: formText(form, "idempotencyKey") ?? "",
      amount: formText(form, "amount") ?? "",
      method: formText(form, "method") ?? "",
      reference: formText(form, "reference") ?? "",
      receivedOn: formText(form, "receivedOn") ?? "",
      note: formText(form, "note") ?? "",
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/fees/payments/${paymentId}`);
}

export async function allocatePaymentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.collect");
  let status: string;
  try {
    ({ status } = await allocatePayment(getDb(), access, {
      paymentId: formText(form, "paymentId") ?? "",
      idempotencyKey: formText(form, "idempotencyKey") ?? "",
      lines: [
        {
          invoiceId: formText(form, "invoiceId") ?? "",
          amount: formText(form, "amount") ?? "",
        },
      ],
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(status === "existing" ? m.alreadyAllocated : m.allocated);
}

export async function allocateOldestFirstAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.collect");
  let status: string;
  try {
    ({ status } = await allocatePaymentOldestFirst(getDb(), access, {
      paymentId: formText(form, "paymentId") ?? "",
      idempotencyKey: formText(form, "idempotencyKey") ?? "",
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    status === "created"
      ? m.allocated
      : status === "existing"
        ? m.alreadyAllocated
        : m.nothingToAllocate,
  );
}

export async function reversePaymentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.manage");
  let status: string;
  try {
    ({ status } = await reversePayment(getDb(), access, {
      paymentId: formText(form, "paymentId") ?? "",
      reason: formText(form, "reason") ?? "",
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    status === "reversed" ? m.reversedDone : m.alreadyReversed,
  );
}

export async function reverseAllocationAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.manage");
  let status: string;
  try {
    ({ status } = await reversePaymentAllocation(getDb(), access, {
      allocationId: formText(form, "allocationId") ?? "",
      reason: formText(form, "reason") ?? "",
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    status === "reversed" ? m.allocationReversedDone : m.alreadyReversed,
  );
}

/** Queues the receipt's WhatsApp message again (Phase 25B.2): `messages.resend`; the service checks the branch again. */
export async function resendReceiptAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.resend");
  try {
    await resendReceipt(getDb(), access, formText(form, "paymentId") ?? "");
  } catch (error) {
    if (error instanceof ResendRefusedError)
      return {
        status: "error",
        message: messages.whatsapp.resendRefused[error.reason],
        fieldErrors: {},
        values: {},
      };
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.whatsapp.resent);
}
