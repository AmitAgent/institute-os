"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { field, formOutcome, ticked } from "@/modules/super-admin/form";
import { requireProvider } from "@/modules/super-admin/session";
import {
  addSupportRequest,
  answerWebsiteRequest,
  saveSupportRequest,
} from "@/modules/super-admin/support";

const m = messages.superAdmin;
const progress = (form: FormData) => ({
  helper: field(form, "helper"),
  technical: ticked(form, "technical"),
  status: field(form, "status") as never,
  minutes: field(form, "minutes"),
  km: field(form, "km"),
});

export async function addSupportAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.support.added, () =>
    addSupportRequest(provider, field(form, "slug"), {
      ...progress(form),
      openedOn: field(form, "openedOn"),
      problem: field(form, "problem"),
    }),
  );
}

export async function saveSupportAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.saved, () =>
    saveSupportRequest(provider, field(form, "id"), progress(form)),
  );
}

export async function answerRequestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.support.sent, () =>
    answerWebsiteRequest(provider, field(form, "slug"), {
      id: field(form, "id"),
      response: field(form, "response"),
    }),
  );
}
