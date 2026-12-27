"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  approvePromo,
  checkPromoUpload,
  discardPromo,
  editPromo,
  requestPromo,
  retryPromoRender,
  savePromoSettings,
  uploadPromo,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { setFeatureFlag } from "@/modules/operations";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { promoPorts } from "@/modules/promo-sources";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "../action-state";

/**
 * Promo Shorts actions (Phase 92, ADR-0101). Thin: the permission first, then plain values to the services, which
 * check it again together with the switch, the state and every source.
 */
const m = messages.carryon.promos;
const errors: Record<string, string> = messages.carryon.errors;
const id = (form: FormData) => formText(form, "id") ?? "";
const done = (message: string) => {
  revalidatePath("/admin/carryon/promos");
  return successState(message);
};

export async function switchPromosAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("features.manage");
  const enabled = form.get("enabled") === "true";
  try {
    await setFeatureFlag(getDb(), access, {
      key: "carryon.promo_shorts",
      enabled,
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(enabled ? m.switchedOn : m.switchedOff);
}

export async function savePromoScheduleAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await savePromoSettings(getDb(), access, promoPorts, {
      frequency: (formText(form, "frequency") ?? "") as "daily",
      weekday: formText(form, "weekday") ?? "",
      time: formText(form, "time") ?? "",
      language: (formText(form, "language") ?? "") as "hi",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.scheduleSaved);
}

export async function makePromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let made: Awaited<ReturnType<typeof requestPromo>>;
  try {
    made = await requestPromo(getDb(), access, promoPorts);
  } catch (error) {
    return carryonFailure(error, form);
  }
  if (made.state === "failed") {
    revalidatePath("/admin/carryon/promos");
    return {
      status: "error",
      message:
        errors[made.errorCode ?? ""] ?? messages.carryon.errors.provider_failed,
      fieldErrors: {},
      values: {},
    };
  }
  return done(made.state === "draft" ? m.made : m.makingLater);
}

export async function editPromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const scenes: { heading: string; caption: string }[] = [];
  for (let i = 0; i < 8 && form.has(`heading-${i}`); i += 1)
    scenes.push({
      heading: formText(form, `heading-${i}`) ?? "",
      caption: formText(form, `caption-${i}`) ?? "",
    });
  try {
    await editPromo(getDb(), access, promoPorts, id(form), {
      baseVersion: Number(form.get("version")),
      title: formText(form, "title") ?? "",
      description: formText(form, "description") ?? "",
      scenes,
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.edited);
}

export async function approvePromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  if (form.get("watched") !== "on")
    return {
      status: "error",
      message: messages.carryon.errors.confirmation_required,
      fieldErrors: {},
      values: {},
    };
  try {
    await approvePromo(
      getDb(),
      access,
      promoPorts,
      id(form),
      Number(form.get("version")),
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.approved);
}

export async function discardPromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await discardPromo(getDb(), access, id(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.discarded);
}

export async function retryPromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await retryPromoRender(getDb(), access, promoPorts, id(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.retried);
}

export async function uploadPromoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let sent: { youtubeVideoId: string | null };
  try {
    sent = await uploadPromo(getDb(), access, promoPorts, id(form), {
      privacy: formText(form, "privacy") ?? "",
      confirmPublic: form.get("confirmPublic") === "on",
    });
  } catch (error) {
    revalidatePath("/admin/carryon/promos");
    return carryonFailure(error, form);
  }
  return done(sent.youtubeVideoId ? m.uploaded : m.uploadedWait);
}

export async function checkPromoUploadAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await checkPromoUpload(getDb(), access, id(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  return done(m.checked);
}
