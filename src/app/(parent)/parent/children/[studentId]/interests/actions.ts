"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/modules/identity-access/context";
import { addChildInterest, deleteChildInterest } from "@/modules/parent-portal";

/** A guardian adds or deletes a child's interests (Phase 72). The service checks the link again. */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const back = (form: FormData) =>
  `/parent/children/${encodeURIComponent(text(form, "studentId"))}/interests`;

export async function addChildInterestAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  try {
    await addChildInterest(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "interest"),
    );
  } catch (error) {
    if (
      !(error instanceof Error) ||
      (error.name !== "ExperienceError" && error.name !== "ZodError")
    )
      throw error;
  }
  redirect(back(form));
}

export async function deleteChildInterestAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  try {
    await deleteChildInterest(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "interestId"),
    );
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ExperienceError")
      throw error;
  }
  redirect(back(form));
}
