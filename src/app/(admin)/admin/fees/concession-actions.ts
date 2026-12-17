"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  archiveConcessionType,
  createConcessionType,
  endConcession,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { proposeConcession } from "@/modules/tasks-approvals/approvals";
import { feesFailureState } from "./failure";

/**
 * Concession actions (Phase 43). The permission first, then plain text to the services, which check the account's
 * branch, the type, the head and the approval policy. Nothing here logs.
 */
const m = messages.concessions;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const done = (message: string) => {
  revalidatePath("/admin", "layout");
  return successState(message);
};

export async function proposeConcessionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.read");
  let pending: boolean;
  try {
    const result = await proposeConcession(getDb(), access, {
      feeAccountId: text(form, "feeAccountId"),
      typeId: text(form, "typeId"),
      feeHeadId: text(form, "feeHeadId"),
      basis: text(form, "basis") as "percent",
      percent: text(form, "percent"),
      amount: text(form, "amount"),
      fromMonth: text(form, "fromMonth"),
      toMonth: text(form, "toMonth"),
      reason: text(form, "reason"),
    });
    pending = result.status === "pending";
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(pending ? m.pending : m.applied);
}

export async function endConcessionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.read");
  try {
    await endConcession(getDb(), access, {
      concessionId: text(form, "concessionId"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.ended);
}

export async function createConcessionTypeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await createConcessionType(getDb(), access, {
      name: text(form, "name"),
      category: text(form, "category") as "sibling",
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.addType);
}

export async function archiveConcessionTypeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await archiveConcessionType(getDb(), access, text(form, "typeId"));
  } catch (error) {
    return feesFailureState(error, form);
  }
  return done(m.archiveType);
}
