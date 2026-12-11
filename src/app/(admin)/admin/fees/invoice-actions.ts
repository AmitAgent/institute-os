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
import { cancelFeeInvoice, generateFeeInvoice } from "@/modules/finance";
import { feesFailureState } from "./failure";

/**
 * Invoice actions (Phase 16B). Thin on purpose: `fees.manage` first, then plain text from the form to the services,
 * which check the permission and branch scope again. The institute, branch and amounts never come from the form.
 * Nothing here logs.
 */
const m = messages.fees;

export async function generateInvoiceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.manage");
  let invoiceId: string;
  try {
    const result = await generateFeeInvoice(getDb(), access, {
      feeAccountId: formText(form, "feeAccountId") ?? "",
      period: formText(form, "period") ?? "",
    });
    if (result.status === "nothing_due") return successState(m.nothingDue);
    invoiceId = result.invoiceId;
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/fees/invoices/${invoiceId}`);
}

export async function cancelInvoiceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.manage");
  let status: string;
  try {
    ({ status } = await cancelFeeInvoice(getDb(), access, {
      invoiceId: formText(form, "invoiceId") ?? "",
      reason: formText(form, "reason") ?? "",
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    status === "cancelled" ? m.cancelledDone : m.alreadyCancelled,
  );
}
