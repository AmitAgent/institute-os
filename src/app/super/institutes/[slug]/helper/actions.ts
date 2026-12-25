"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { field, formOutcome } from "@/modules/super-admin/form";
import { changeHelper } from "@/modules/super-admin/helpers";
import { requireProvider } from "@/modules/super-admin/session";

export async function changeHelperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, messages.superAdmin.helper.changed, () =>
    changeHelper(provider, field(form, "slug"), {
      helper: field(form, "helper"),
      from: field(form, "from"),
    }),
  );
}
