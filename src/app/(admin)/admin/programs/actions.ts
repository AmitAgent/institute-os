"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { failureState } from "@/modules/organisation/action-errors";
import {
  archiveProgram,
  createProgram,
  restoreProgram,
  successState,
  updateProgram,
  type FormState,
} from "@/modules/organisation";

/** Program actions (Phase 07). Same rules as the branch actions: check first, tenant from the server. */
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

export async function createProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("programs.manage");
  let createdId: string;
  try {
    createdId = (
      await createProgram(getDb(), access, {
        code: text(form, "code") ?? "",
        name: text(form, "name") ?? "",
        description: text(form, "description"),
        academicModel: text(form, "academicModel") as "school" | "coaching",
      })
    ).id;
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/programs/${createdId}`);
}

export async function updateProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("programs.manage");
  try {
    await updateProgram(getDb(), access, text(form, "programId") ?? "", {
      name: text(form, "name") ?? "",
      description: text(form, "description"),
    });
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}

export async function archiveProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("programs.manage");
  try {
    await archiveProgram(getDb(), access, text(form, "programId") ?? "");
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}

export async function restoreProgramAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("programs.manage");
  try {
    await restoreProgram(getDb(), access, text(form, "programId") ?? "");
  } catch (error) {
    return failureState(error);
  }
  revalidatePath("/admin", "layout");
  return successState(messages.organisation.saved);
}
