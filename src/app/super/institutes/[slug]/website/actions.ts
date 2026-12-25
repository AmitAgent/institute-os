"use server";
import { revalidatePath } from "next/cache";
import { messages } from "@/lib/messages";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import {
  addWebsitePhoto,
  makeMainPhoto,
  removeWebsitePhoto,
  saveWebsiteTemplate,
  WebsiteInputError,
} from "@/modules/super-admin/website";

/** The website's template and photos (Phase 82). The provider check first; the service checks every value and file. */
const m = messages.superAdmin;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

async function outcome(
  form: FormData,
  done: string,
  work: () => Promise<void>,
): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    const input = error instanceof WebsiteInputError ? error : null;
    const missing = error instanceof InstituteNotFoundError;
    if (!input && !missing)
      console.error("super_admin_failed", (error as Error)?.name ?? "unknown");
    return {
      status: "error",
      message: input?.message ?? (missing ? m.notFound : m.failed),
      fieldErrors: input?.field ? { [input.field]: input.message } : {},
      values: { description: text(form, "description") },
    };
  }
  revalidatePath("/super", "layout");
  return successState(done);
}

export async function saveTemplateAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return outcome(form, m.website.templateSaved, () =>
    saveWebsiteTemplate(provider, text(form, "slug"), text(form, "template")),
  );
}

export async function addPhotoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  const file = form.get("photo");
  return outcome(form, m.website.added, async () =>
    addWebsitePhoto(provider, text(form, "slug"), {
      file:
        file instanceof File
          ? new Uint8Array(await file.arrayBuffer())
          : new Uint8Array(),
      description: text(form, "description"),
      agreed: text(form, "agreed") === "yes",
    }),
  );
}

export async function mainPhotoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return outcome(form, m.website.mainDone, () =>
    makeMainPhoto(provider, text(form, "slug"), text(form, "photoId")),
  );
}

export async function removePhotoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const provider = await requireProvider();
  return outcome(form, m.website.removed, async () => {
    if (text(form, "confirm") !== "yes")
      throw new WebsiteInputError(m.website.confirmNeeded, null);
    await removeWebsitePhoto(
      provider,
      text(form, "slug"),
      text(form, "photoId"),
    );
  });
}
