"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { field, formOutcome } from "@/modules/super-admin/form";
import { providerToday } from "@/modules/super-admin/input";
import {
  changeInstituteJob,
  requestInstitute,
} from "@/modules/super-admin/new-institute";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin.add;

export async function addInstituteAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const f = (name: string) => field(form, name);
  const [year, month] = providerToday().split("-").map(Number) as [
    number,
    number,
  ];
  return formOutcome(form, m.done, () =>
    requestInstitute(
      provider,
      {
        name: f("name"),
        slug: f("slug"),
        presetKey: f("presetKey"),
        domain: f("domain"),
        branchName: f("branchName"),
        ownerName: f("ownerName"),
        ownerEmail: f("ownerEmail"),
        ownerPassword: f("ownerPassword"),
        freeMonths: f("freeMonths"),
        helper: f("helper"),
        kind: f("kind") as never,
        contactName: f("contactName"),
        contactPhone: f("contactPhone"),
        address: f("address"),
        joinedOn: f("joinedOn"),
        setupFee: f("setupFee"),
        notes: f("notes"),
      },
      // Academic years start in spring: before April the current one started last year.
      month < 4 ? year - 1 : year,
    ),
  );
}

export async function retryJobAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.retried, () =>
    changeInstituteJob(provider, field(form, "slug"), "retry"),
  );
}

export async function removeJobAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return formOutcome(form, m.removed, () =>
    changeInstituteJob(provider, field(form, "slug"), "remove"),
  );
}
