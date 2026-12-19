"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { setEducationAiBudget } from "@/modules/education/ai";
import { setFeatureFlag } from "@/modules/operations";
import { screenFailureState } from "@/modules/operations/failure";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";

const m = messages.features;

/** Switches one feature on or off (Phase 58). The service checks `features.manage` across every branch again. */
export async function setFeatureAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("features.manage");
  const enabled = form.get("enabled") === "true";
  try {
    await setFeatureFlag(getDb(), access, {
      key: String(form.get("key") ?? "") as "education.lessons",
      enabled,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(enabled ? m.switchedOn : m.switchedOff);
}

/** Sets the monthly education AI budget in US dollars (Phase 59). 0 stops AI help; manual work continues. */
export async function setEducationBudgetAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("features.manage");
  try {
    await setEducationAiBudget(getDb(), access, form.get("usd"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/features");
  return successState(m.budgetSaved);
}
