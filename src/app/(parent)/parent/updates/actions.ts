"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/modules/identity-access/context";
import { setMyUpdateOptOut } from "@/modules/parent-portal";

/** A guardian stops or restarts one type of parent update for themselves (Phase 73). */
export async function setOptOutAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  const type = form.get("type");
  try {
    await setMyUpdateOptOut(
      getDb(),
      access,
      typeof type === "string" ? type : "",
      form.get("optOut") === "yes",
    );
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ZodError") throw error;
  }
  redirect("/parent/updates");
}
