"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { confirmOnboardingStep } from "@/modules/growth";
import { requirePermission } from "@/modules/identity-access/context";
import { ZodError } from "zod";

/** Getting started (Phase 66): the owner confirms a step the system cannot see. */
export async function confirmStepAction(form: FormData) {
  const access = await requirePermission("features.manage");
  const step = String(form.get("step") ?? "");
  try {
    await confirmOnboardingStep(getDb(), access, {
      step: step as "backups",
      note: String(form.get("note") ?? ""),
    });
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    redirect(
      `/admin/onboarding?error=${step === "training" ? "training" : "backups"}`,
    );
  }
  revalidatePath("/admin/onboarding");
  redirect("/admin/onboarding?saved=1");
}
