"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { saveMyNotificationPreferences } from "@/modules/parent-portal";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

const m = messages.parentPortal;

/** Saves the signed-in parent's own message preferences (Phase 21B). The guardian comes from the session only. */
export async function savePreferencesAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.parent.access");
  const on = (name: string) => form.get(name) === "on";
  try {
    await saveMyNotificationPreferences(getDb(), access, {
      whatsappOptIn: on("whatsappOptIn"),
      smsOptIn: on("smsOptIn"),
      emailOptIn: on("emailOptIn"),
      noticesEnabled: on("noticesEnabled"),
      attendanceEnabled: on("attendanceEnabled"),
      feesEnabled: on("feesEnabled"),
      quietHoursStart: formText(form, "quietHoursStart") ?? "",
      quietHoursEnd: formText(form, "quietHoursEnd") ?? "",
    });
  } catch (error) {
    const fieldErrors: Record<string, string> = {};
    if (error instanceof ZodError) {
      for (const issue of error.issues) {
        const field = String(issue.path[0] ?? "");
        if (field && !(field in fieldErrors))
          fieldErrors[field] = issue.message;
      }
    }
    return {
      status: "error",
      message:
        error instanceof ZodError
          ? "Please check the highlighted fields."
          : error instanceof Error && error.name === "NotAGuardianError"
            ? error.message
            : "Something went wrong. Please try again.",
      fieldErrors,
      values: {},
    };
  }
  revalidatePath("/parent/preferences");
  return successState(m.preferencesSaved);
}
