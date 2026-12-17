"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import type { FeeStructureTermsInput } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  cancelApproval,
  changeFeeStructure,
  decideApproval,
  saveApprovalPolicy,
} from "@/modules/tasks-approvals/approvals";
import { parseRupees } from "@/modules/finance/money";
import { feesFailureState } from "../fees/failure";

/**
 * Approval actions (Phase 27B). Thin: staff only (`portal.admin.access`) or the one key that decides it, then the services, which check
 * again (approver permission from the policy, never your own request, branch scope). Nothing here logs.
 */
const m = messages.approvals;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

function done(message: string): FormState {
  revalidatePath("/admin/approvals");
  revalidatePath("/admin/fees", "layout");
  return successState(message);
}

/** A proposer (`fees.propose`, or a grant of it on this structure) asks for a fee change. */
export async function proposeFeeChangeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  try {
    await changeFeeStructure(getDb(), access, text(form, "structureId"), {
      name: text(form, "name"),
      amount: text(form, "amount"),
      scheduleKind: text(
        form,
        "scheduleKind",
      ) as FeeStructureTermsInput["scheduleKind"],
      intervalMonths: text(form, "intervalMonths"),
      dueDay: text(form, "dueDay"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.sent);
}

export async function decideApprovalAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  const decision = text(form, "decision") === "approve" ? "approve" : "reject";
  try {
    await decideApproval(
      getDb(),
      access,
      text(form, "requestId"),
      decision,
      text(form, "note"),
    );
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(decision === "approve" ? m.approved : m.rejected);
}

export async function cancelApprovalAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  try {
    await cancelApproval(getDb(), access, text(form, "requestId"));
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.cancelled);
}

export async function saveApprovalPolicyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("approvals.manage");
  try {
    const action =
      text(form, "policyAction") === "fee_concession"
        ? "fee_concession"
        : "fee_structure.update";
    const limitText = text(form, "limit").trim();
    await saveApprovalPolicy(getDb(), access, {
      action,
      active: form.get("active") === "on",
      allowSelfApproval: form.get("allowSelfApproval") === "on",
      limitPaise:
        action === "fee_concession" && limitText !== ""
          ? parseRupeesOrZero(limitText)
          : null,
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.policySaved);
}

/** "500" → 50000 paise; "0" → 0 (every concession needs approval). */
function parseRupeesOrZero(text: string): number {
  return text.replace(/[,\s]/g, "") === "0" ? 0 : parseRupees(text);
}
