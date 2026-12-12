"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  checkTextProvider,
  createWorkspace,
  formatMicroUsd,
  saveBrandingProfile,
  saveBudget,
  saveChannelSettings,
  splitList,
  updateWorkspace,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "./action-state";

/**
 * CarryON settings actions (Phase 29A). Thin: the permission first, then plain values to the services, which check it
 * again. The institute and the person come from the session, never the form.
 */
const m = messages.carryon;

export async function createWorkspaceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await createWorkspace(getDb(), access, {
      name: formText(form, "name") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.created);
}

export async function updateWorkspaceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await updateWorkspace(getDb(), access, {
      name: formText(form, "name") ?? "",
      status: formText(form, "status") === "paused" ? "paused" : "active",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.workspaceSaved);
}

export async function saveChannelSettingsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await saveChannelSettings(getDb(), access, {
      shortsEnabled: form.get("shortsEnabled") === "on",
      longFormEnabled: form.get("longFormEnabled") === "on",
      liveEnabled: form.get("liveEnabled") === "on",
      defaultVisibility: (formText(form, "defaultVisibility") ??
        "") as "private",
      topics: formText(form, "topics") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.channelSaved);
}

export async function saveBrandingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await saveBrandingProfile(getDb(), access, {
      displayName: formText(form, "displayName") ?? "",
      teacherName: formText(form, "teacherName") ?? "",
      address: formText(form, "address") ?? "",
      contactPhone: formText(form, "contactPhone") ?? "",
      contactEmail: formText(form, "contactEmail") ?? "",
      websiteUrl: formText(form, "websiteUrl") ?? "",
      socialLinks: splitList(formText(form, "socialLinks")),
      standardDescription: formText(form, "standardDescription") ?? "",
      disclaimer: formText(form, "disclaimer") ?? "",
      defaultLanguage: (formText(form, "defaultLanguage") ?? "") as "en",
      defaultHashtags: splitList(formText(form, "defaultHashtags")),
      playlistPreferences: formText(form, "playlistPreferences") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.brandingSaved);
}

export async function saveBudgetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await saveBudget(getDb(), access, {
      monthlyLimitUsd: formText(form, "monthlyLimitUsd") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.budgetSaved);
}

export async function checkProviderAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let cost: number;
  try {
    ({ costMicroUsd: cost } = await checkTextProvider(getDb(), access));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon");
  return successState(m.checkOk.replace("{cost}", formatMicroUsd(cost)));
}
