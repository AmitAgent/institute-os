"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/modules/identity-access/context";
import { handInChildHomework } from "@/modules/parent-portal";

/** A guardian marks their child's homework handed in (Phase 69). Only a linked child with homework access. */
export async function handInForChildAction(form: FormData): Promise<void> {
  const access = await requirePermission("portal.parent.access");
  const value = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };
  const studentId = value("studentId");
  let outcome = "done";
  try {
    await handInChildHomework(
      getDb(),
      access,
      studentId,
      value("itemId"),
      value("note"),
    );
  } catch (error) {
    // A refusal (already decided, not this family's child) or a too-long note; anything else is a real fault.
    if (
      error instanceof Error &&
      ("code" in error || error.name === "ZodError")
    )
      outcome = "failed";
    else throw error;
  }
  redirect(
    `/parent/children/${encodeURIComponent(studentId)}/history?handin=${outcome}`,
  );
}
