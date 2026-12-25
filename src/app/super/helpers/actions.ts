"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { field, formOutcome, ticked } from "@/modules/super-admin/form";
import {
  addHelper,
  cancelHelperPayment,
  payHelper,
  saveHelper,
} from "@/modules/super-admin/helpers";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin;
const helperInput = (form: FormData) => ({
  name: field(form, "name"),
  phone: field(form, "phone"),
  language: field(form, "language"),
  joiningPercent: field(form, "joiningPercent"),
  monthly: field(form, "monthly"),
});
const number = (form: FormData) => Number(field(form, "number"));

export async function addHelperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.helpers.added, () =>
    addHelper(provider, helperInput(form)),
  );
}

export async function saveHelperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.saved, () =>
    saveHelper(provider, number(form), {
      ...helperInput(form),
      leftOn: field(form, "leftOn"),
      reviewed: ticked(form, "reviewed"),
    }),
  );
}

export async function payHelperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.helpers.payDone, () =>
    payHelper(provider, {
      helper: number(form),
      slug: field(form, "slug"),
      kind: field(form, "kind"),
      periodStart: field(form, "periodStart"),
      amountPaise: Number(field(form, "amountPaise")),
      paidOn: field(form, "paidOn"),
      reference: field(form, "reference"),
    }),
  );
}

export async function cancelPaymentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.helpers.cancelDone, () =>
    cancelHelperPayment(provider, {
      helper: number(form),
      paymentId: field(form, "paymentId"),
      note: field(form, "note"),
    }),
  );
}
