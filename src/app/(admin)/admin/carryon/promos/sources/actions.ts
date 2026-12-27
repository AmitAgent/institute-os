"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import {
  addPromoFee,
  addPromoOpening,
  addPromoPhoto,
  addPromoTopper,
  PromoSourceError,
  removePromoSource,
  setPromoFeePublic,
} from "@/modules/promo-sources";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "../../action-state";

/** What promo Shorts may use (Phase 92). Thin; `src/modules/promo-sources` checks permission, switch and consent. */
const m = messages.carryon.promos.sources;

function failure(error: unknown, form: FormData): FormState {
  const message =
    error instanceof PromoSourceError
      ? m.errors[error.reason]
      : error instanceof FeatureOffError
        ? messages.carryon.errors.promo_off
        : null;
  if (!message) return carryonFailure(error, form);
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries())
    if (typeof value === "string") values[key] = value;
  return { status: "error", message, fieldErrors: {}, values };
}
const done = (message: string) => {
  revalidatePath("/admin/carryon/promos", "layout");
  return successState(message);
};

export async function addPhotoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const file = form.get("photo");
  try {
    if (!(file instanceof File) || !file.size)
      throw new PromoSourceError("photo_type");
    await addPromoPhoto(getDb(), access, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      subject: (formText(form, "subject") ?? "") as "campus",
      description: formText(form, "description") ?? "",
      children: (formText(form, "children") ?? "") as "none",
      studentIds: form.getAll("studentIds").map(String),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.added);
}

export async function addOpeningAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await addPromoOpening(getDb(), access, {
      place: formText(form, "place") ?? "",
      batchId: formText(form, "batchId"),
      opensOn: formText(form, "opensOn"),
      closesOn: formText(form, "closesOn") ?? "",
      startsOn: formText(form, "startsOn"),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.added);
}

export async function addFeeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await addPromoFee(getDb(), access, {
      text: formText(form, "text") ?? "",
      isPublic: form.get("isPublic") === "on",
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.added);
}

export async function setFeePublicAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await setPromoFeePublic(
      getDb(),
      access,
      formText(form, "id") ?? "",
      form.get("isPublic") === "true",
    );
  } catch (error) {
    return failure(error, form);
  }
  return done(m.feeChanged);
}

export async function addTopperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await addPromoTopper(getDb(), access, {
      studentId: formText(form, "studentId") ?? "",
      achievement: formText(form, "achievement") ?? "",
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.added);
}

export async function removeSourceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await removePromoSource(
      getDb(),
      access,
      formText(form, "kind") ?? "",
      formText(form, "id") ?? "",
    );
  } catch (error) {
    return failure(error, form);
  }
  return done(m.removed);
}
