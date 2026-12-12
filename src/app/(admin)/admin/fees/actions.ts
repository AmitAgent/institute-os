"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  archiveFeeHead,
  archiveFeeStructure,
  createFeeHead,
  createFeeStructure,
  renameFeeHead,
  restoreFeeHead,
  restoreFeeStructure,
  type FeeStructureTermsInput,
} from "@/modules/finance";
import { changeFeeStructure } from "@/modules/tasks-approvals/approvals";
import { feesFailureState } from "./failure";

/**
 * Fee configuration actions (Phase 15A.2). Thin on purpose: `fees.configure` (owner only until Phase 27) first, then
 * plain text from the form to the services, which check the permission and branch scope again, take the branch from
 * the chosen branch-program pair and turn rupee text into integer paise. Nothing here logs.
 */
const m = messages.fees;

function termsFromForm(form: FormData): FeeStructureTermsInput {
  return {
    name: formText(form, "name") ?? "",
    amount: formText(form, "amount") ?? "",
    scheduleKind: (formText(form, "scheduleKind") ??
      "") as FeeStructureTermsInput["scheduleKind"],
    intervalMonths: formText(form, "intervalMonths") ?? "",
    dueDay: formText(form, "dueDay") ?? "",
  };
}

export async function createFeeHeadAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await createFeeHead(getDb(), access, {
      name: formText(form, "name") ?? "",
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.headSaved);
}

export async function renameFeeHeadAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await renameFeeHead(getDb(), access, formText(form, "feeHeadId") ?? "", {
      name: formText(form, "name") ?? "",
    });
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.headSaved);
}

export async function archiveFeeHeadAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await archiveFeeHead(getDb(), access, formText(form, "feeHeadId") ?? "");
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.archived);
}

export async function restoreFeeHeadAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await restoreFeeHead(getDb(), access, formText(form, "feeHeadId") ?? "");
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.restored);
}

export async function createFeeStructureAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  let id: string;
  try {
    ({ id } = await createFeeStructure(getDb(), access, {
      feeHeadId: formText(form, "feeHeadId") ?? "",
      branchProgramId: formText(form, "branchProgramId") ?? "",
      academicYearId: formText(form, "academicYearId") ?? "",
      classId: formText(form, "classId") ?? "",
      courseId: formText(form, "courseId") ?? "",
      ...termsFromForm(form),
    }));
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  redirect(`/admin/fees/structures/${id}`);
}

export async function updateFeeStructureAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  let pending = false;
  try {
    // Follows the institute's approval policy (Phase 27B): applied at once without one, otherwise sent for approval.
    const result = await changeFeeStructure(
      getDb(),
      access,
      formText(form, "structureId") ?? "",
      { ...termsFromForm(form), reason: formText(form, "reason") ?? "" },
    );
    pending = result.status === "pending";
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  revalidatePath("/admin/approvals");
  return successState(pending ? messages.approvals.sent : m.structureSaved);
}

export async function archiveFeeStructureAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await archiveFeeStructure(
      getDb(),
      access,
      formText(form, "structureId") ?? "",
    );
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.archived);
}

export async function restoreFeeStructureAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("fees.configure");
  try {
    await restoreFeeStructure(
      getDb(),
      access,
      formText(form, "structureId") ?? "",
    );
  } catch (error) {
    return feesFailureState(error, form);
  }
  revalidatePath("/admin/fees", "layout");
  return successState(m.restored);
}
