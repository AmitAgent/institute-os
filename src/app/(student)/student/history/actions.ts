"use server";
import { redirect } from "next/navigation";
import { requirePermission } from "@/modules/identity-access/context";
import { handInMyHomework } from "@/modules/student-portal";
import { getDb } from "@/lib/db";

/** The student marks their own homework handed in (Phase 69). The student comes from the session only. */
export async function handInAction(form: FormData): Promise<void> {
  const access = await requirePermission("portal.student.access");
  const itemId = form.get("itemId");
  const note = form.get("note");
  let outcome = "done";
  try {
    await handInMyHomework(
      getDb(),
      access,
      typeof itemId === "string" ? itemId : "",
      typeof note === "string" ? note : "",
    );
  } catch (error) {
    if (error instanceof Error && "code" in error) outcome = "failed";
    else if (error instanceof Error && error.name === "ZodError")
      outcome = "failed";
    else throw error;
  }
  redirect(`/student/history?handin=${outcome}`);
}
