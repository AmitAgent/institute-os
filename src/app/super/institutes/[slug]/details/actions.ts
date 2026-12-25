"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { saveInstituteDetails } from "@/modules/super-admin/details";
import { field, formOutcome } from "@/modules/super-admin/form";
import { requireProvider } from "@/modules/super-admin/session";

export async function saveDetailsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const f = (name: string) => field(form, name);
  return formOutcome(form, messages.superAdmin.saved, () =>
    saveInstituteDetails(provider, f("slug"), {
      kind: f("kind") as never,
      contactName: f("contactName"),
      contactPhone: f("contactPhone"),
      address: f("address"),
      joinedOn: f("joinedOn"),
      setupFee: f("setupFee"),
      setupPaidOn: f("setupPaidOn"),
      setupReference: f("setupReference"),
      trainingDoneOn: f("trainingDoneOn"),
      notes: f("notes"),
    }),
  );
}
