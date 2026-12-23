"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { closeSupportRequest, raiseSupportRequest } from "@/modules/growth";
import { growthNotice } from "@/modules/growth/notices";
import { requirePermission } from "@/modules/identity-access/context";

/** Help and support (Phase 66, ADR-0071). The service checks the permission and the institute again. */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

export async function raiseAction(form: FormData) {
  const access = await requirePermission("support.request");
  let id = "";
  try {
    ({ id } = await raiseSupportRequest(getDb(), access, {
      topic: text(form, "topic") as "question",
      subject: text(form, "subject"),
      body: text(form, "body"),
      screen: text(form, "screen"),
    }));
  } catch (error) {
    redirect(`/admin/support?notice=${growthNotice(error)}`);
  }
  revalidatePath("/admin/support");
  redirect(`/admin/support/${id}?sent=1`);
}

export async function closeAction(form: FormData) {
  const access = await requirePermission("support.request");
  const id = text(form, "requestId");
  try {
    await closeSupportRequest(getDb(), access, id);
  } catch (error) {
    redirect(`/admin/support?notice=${growthNotice(error)}`);
  }
  revalidatePath("/admin/support");
  redirect(`/admin/support/${id}`);
}
