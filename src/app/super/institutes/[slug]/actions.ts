"use server";
import { revalidatePath } from "next/cache";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { MaintenanceInputError } from "@/modules/maintenance";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  cancelInstituteRecharge,
  InstituteNotFoundError,
  recordInstituteRecharge,
} from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";

/**
 * Recharges recorded by the provider (Phase 80, ADR-0092): the same service and rules as `npm run maintenance`. The
 * provider check first; each attempt and its result go to the provider's audit log.
 */
const m = messages.superAdmin;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const span = (template: string, r: { startsOn: string; endsOn: string }) =>
  template
    .replace("{from}", formatDay(r.startsOn))
    .replace("{to}", formatDay(r.endsOn));

function failure(error: unknown, form: FormData): FormState {
  const known =
    error instanceof MaintenanceInputError
      ? error.message
      : error instanceof InstituteNotFoundError
        ? m.notFound
        : null;
  if (!known)
    console.error("super_admin_failed", (error as Error)?.name ?? "unknown");
  const values: Record<string, string> = {};
  for (const [key, value] of form)
    if (typeof value === "string") values[key] = value;
  return {
    status: "error",
    message: known ?? m.failed,
    fieldErrors: {},
    values,
  };
}

export async function recordRechargeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const kind = text(form, "kind") === "free" ? "free" : "paid";
  try {
    const { recharge } = await recordInstituteRecharge(
      provider,
      text(form, "slug"),
      {
        kind,
        months: Number(text(form, "months")),
        paidOn: kind === "paid" ? text(form, "paidOn") : undefined,
        reference: kind === "paid" ? text(form, "reference") : undefined,
        note: text(form, "note"),
        expectedValidUntil: text(form, "validUntil") || null,
      },
    );
    revalidatePath("/super", "layout");
    return successState(span(m.record.done, recharge));
  } catch (error) {
    return failure(error, form);
  }
}

export async function cancelRechargeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  if (text(form, "confirm") !== "yes")
    return failure(new MaintenanceInputError(m.cancel.confirmNeeded), form);
  try {
    const { recharge } = await cancelInstituteRecharge(
      provider,
      text(form, "slug"),
      { rechargeId: text(form, "rechargeId"), note: text(form, "note") },
    );
    revalidatePath("/super", "layout");
    return successState(span(m.cancel.done, recharge));
  } catch (error) {
    return failure(error, form);
  }
}
