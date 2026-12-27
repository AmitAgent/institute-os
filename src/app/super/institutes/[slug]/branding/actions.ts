"use server";
import { revalidatePath } from "next/cache";
import type { Theme } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  BrandingInputError,
  saveInstituteBranding,
} from "@/modules/super-admin/branding";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";

const m = messages.superAdmin;
const FIELDS = [
  "name",
  "brandName",
  "shortName",
  "tagline",
  "primaryColor",
  "accentColor",
  "theme",
  "welcomeLine",
] as const;

/** Saves an institute's branding (Phase 81). The provider check first; the service checks every value and the file. */
export async function saveBrandingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const values = Object.fromEntries(
    FIELDS.map((f) => [f, formText(form, f) ?? ""]),
  ) as Record<(typeof FIELDS)[number], string>;
  const file = form.get("logo");
  const photo = form.get("signInPhoto");
  try {
    await saveInstituteBranding(
      provider,
      formText(form, "slug") ?? "",
      values as typeof values & { theme: Theme },
      // A form without a chosen file sends an empty one.
      file instanceof File && file.size > 0
        ? new Uint8Array(await file.arrayBuffer())
        : formText(form, "removeLogo") === "yes"
          ? "remove"
          : null,
      photo instanceof File && photo.size > 0
        ? {
            file: new Uint8Array(await photo.arrayBuffer()),
            agreed: formText(form, "photoAgreed") === "yes",
          }
        : formText(form, "removeSignInPhoto") === "yes"
          ? "remove"
          : null,
    );
  } catch (error) {
    const input = error instanceof BrandingInputError ? error : null;
    const missing = error instanceof InstituteNotFoundError;
    if (!input && !missing)
      console.error("super_admin_failed", (error as Error)?.name ?? "unknown");
    return {
      status: "error",
      message: input?.message ?? (missing ? m.notFound : m.failed),
      fieldErrors: input?.fieldErrors ?? {},
      values,
    };
  }
  revalidatePath("/super", "layout");
  return successState(m.branding.saved);
}
