"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import {
  generateBills,
  previewMonth,
  repairFeeAccounts,
  saveBillingAutomation,
  type GenerateBillsResult,
  type MonthPreview,
  type RepairResult,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { feesFailureState } from "../failure";

/**
 * Billing a whole month (Phase 110). The services check permission and branches again. The browser sends back only the
 * count and total it showed, to be compared; every amount is worked out again on the server.
 */
export async function previewMonthAction(
  period: string,
): Promise<MonthPreview | null> {
  const access = await requirePermission("fees.read");
  try {
    return await previewMonth(getDb(), access, String(period));
  } catch (error) {
    console.error("[fee-billing] preview failed", safeErrorSummary(error));
    return null;
  }
}

export async function generateBillsAction(
  period: string,
  seen: { count: number; totalPaise: number },
): Promise<GenerateBillsResult | null> {
  const access = await requirePermission("fees.manage");
  try {
    const result = await generateBills(getDb(), access, {
      period: String(period),
      seen: {
        count: Number(seen?.count),
        totalPaise: Number(seen?.totalPaise),
      },
    });
    if (result.status === "done") revalidatePath("/admin", "layout");
    return result;
  } catch (error) {
    console.error("[fee-billing] generate failed", safeErrorSummary(error));
    return null;
  }
}

export async function repairAccountsAction(
  seen: number,
): Promise<RepairResult | null> {
  const access = await requirePermission("fees.manage");
  try {
    const result = await repairFeeAccounts(getDb(), access, Number(seen));
    if (result.status === "done") revalidatePath("/admin", "layout");
    return result;
  } catch (error) {
    console.error("[fee-billing] repair failed", safeErrorSummary(error));
    return null;
  }
}

export async function saveAutomationAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await saveBillingAutomation(getDb(), access, {
      automatic: formText(form, "automatic") === "on",
      billingDay: formText(form, "billingDay") ?? "",
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(messages.monthlyBills.saved);
}
