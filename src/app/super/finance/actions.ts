"use server";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import {
  decideApproval,
  proposeDecision,
  proposeDistribution,
  proposeProfitShare,
  proposeReversal,
} from "@/modules/super-admin/approvals";
import {
  recordMovement,
  recordSetupPayment,
} from "@/modules/super-admin/finance";
import { field, formOutcome, ticked } from "@/modules/super-admin/form";
import { syncLedger } from "@/modules/super-admin/ledger-sync";
import { requirePartner } from "@/modules/super-admin/partners";
import { requireProvider } from "@/modules/super-admin/session";

const f = messages.superAdmin.finance;
const common = (form: FormData) => ({
  amount: field(form, "amount"),
  paidOn: field(form, "paidOn"),
  method: field(form, "method") as never,
  reference: field(form, "reference"),
  description: field(form, "description"),
  key: field(form, "key"),
  confirmed: ticked(form, "confirmed"),
});

export async function recordMovementAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  return formOutcome(form, f.recorded, () =>
    recordMovement(partner, {
      ...common(form),
      type: field(form, "type") as never,
      purpose: field(form, "purpose"),
      slug: field(form, "slug"),
    }),
  );
}

export async function recordSetupPaymentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  return formOutcome(form, f.recorded, () =>
    recordSetupPayment(partner, { ...common(form), slug: field(form, "slug") }),
  );
}

export async function syncLedgerAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  let done = "";
  const state = await formOutcome(form, "", async () => {
    const { posted, waiting } = await syncLedger(partner);
    done = f.sync.done
      .replace("{posted}", String(posted))
      .replace("{waiting}", String(waiting.length));
  });
  return state.status === "success" ? { ...state, message: done } : state;
}

export async function proposeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const v = (name: string) => field(form, name);
  return formOutcome(form, f.approvals.sent, async () => {
    switch (v("ask")) {
      case "reversal":
        return proposeReversal(partner, {
          number: v("number"),
          note: v("note"),
        });
      case "profit_share":
        return proposeProfitShare(partner, {
          amount: v("amount"),
          note: v("note"),
        });
      case "distribution":
        return proposeDistribution(partner, {
          partner: v("partner"),
          amount: v("amount"),
          method: v("method"),
          reference: v("reference"),
          note: v("note"),
        });
      case "decision":
        return proposeDecision(partner, { note: v("note") });
      default:
        throw new Error("Unknown request");
    }
  });
}

export async function decideAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const decision = field(form, "decision");
  return formOutcome(form, f.approvals.done, async () => {
    if (
      decision !== "approved" &&
      decision !== "refused" &&
      decision !== "withdrawn"
    )
      throw new Error("Unknown decision");
    await decideApproval(partner, field(form, "id"), decision);
  });
}
