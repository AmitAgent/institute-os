"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import {
  GrowthError,
  loadDefaultRubrics,
  updateDimension,
} from "@/modules/growth-profile";
import { requirePermission } from "@/modules/identity-access/context";
import { assertFeature } from "@/modules/operations/feature-flags";

/** Growth rubric actions (Phase 70). The service checks `growth.manage` again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

export async function loadRubricsAction(): Promise<void> {
  const access = await requirePermission("growth.manage");
  await assertFeature(getDb(), access.tenantId, "students.growth");
  const { rubrics, dimensions } = await loadDefaultRubrics(getDb(), access);
  redirect(`/admin/growth?loaded=${rubrics}-${dimensions}`);
}

export async function updateDimensionAction(form: FormData): Promise<void> {
  const access = await requirePermission("growth.manage");
  let outcome = "saved";
  try {
    await updateDimension(getDb(), access, {
      dimensionId: value(form, "dimensionId"),
      name: value(form, "name"),
      meaning: value(form, "meaning"),
      evidenceHint: value(form, "evidenceHint"),
    });
  } catch (error) {
    if (error instanceof GrowthError) outcome = error.message;
    else if (error instanceof ZodError)
      outcome = error.issues[0]?.message ?? "Check the form.";
    else throw error;
  }
  redirect(`/admin/growth?saved=${encodeURIComponent(outcome)}`);
}
