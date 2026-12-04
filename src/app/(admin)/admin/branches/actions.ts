"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { failureState } from "@/modules/organisation/action-errors";
import {
  archiveBranch,
  createBranch,
  offerProgramAtBranch,
  restoreBranch,
  successState,
  updateBranch,
  withdrawProgramFromBranch,
  type FormState,
} from "@/modules/organisation";

/**
 * Branch actions (Phase 07). Every action starts with requirePermission, then the service checks again
 * (permission, unlimited branch scope, this institute's rows only). The tenant is never taken from the form.
 * Ids that arrive from the form are only ever looked up inside the institute the server resolved.
 */
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

const branchFields = (form: FormData) => ({
  name: text(form, "name") ?? "",
  addressLine: text(form, "addressLine"),
  city: text(form, "city"),
  state: text(form, "state"),
  postalCode: text(form, "postalCode"),
  contactPhone: text(form, "contactPhone"),
  contactEmail: text(form, "contactEmail"),
});

export async function createBranchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  let createdId: string;
  try {
    createdId = (
      await createBranch(getDb(), access, {
        code: text(form, "code") ?? "",
        ...branchFields(form),
      })
    ).id;
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/branches/${createdId}`);
}

export async function updateBranchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  try {
    await updateBranch(
      getDb(),
      access,
      text(form, "branchId") ?? "",
      branchFields(form),
    );
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}

export async function archiveBranchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  try {
    await archiveBranch(getDb(), access, text(form, "branchId") ?? "");
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}

export async function restoreBranchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  try {
    await restoreBranch(getDb(), access, text(form, "branchId") ?? "");
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}

export async function offerProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  try {
    await offerProgramAtBranch(getDb(), access, {
      branchId: text(form, "branchId") ?? "",
      programId: text(form, "programId") ?? "",
    });
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.offered);
}

export async function withdrawProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("branches.manage");
  try {
    await withdrawProgramFromBranch(getDb(), access, {
      branchId: text(form, "branchId") ?? "",
      programId: text(form, "programId") ?? "",
    });
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.withdrawn);
}
