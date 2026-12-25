"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { field, formOutcome } from "@/modules/super-admin/form";
import { addCost, removeCost } from "@/modules/super-admin/reports";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin.reports;

export async function addCostAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.added, () =>
    addCost(provider, {
      paidOn: field(form, "paidOn"),
      slug: field(form, "slug"),
      label: field(form, "label"),
      amount: field(form, "amount"),
    }),
  );
}

export async function removeCostAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.removed, () =>
    removeCost(provider, field(form, "id")),
  );
}
