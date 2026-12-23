"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  copySharedResource,
  shareReference,
  withdrawShared,
} from "@/modules/growth";
import { growthNotice } from "@/modules/growth/notices";
import { requirePermission } from "@/modules/identity-access/context";

/** The shared library (Phase 66, ADR-0071). The services check the switch, ownership and the material again. */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const referencePage = (id: string) =>
  /^[0-9a-f-]{36}$/.test(id)
    ? `/admin/concepts/references/${id}`
    : "/admin/concepts/references";

export async function shareAction(form: FormData) {
  const access = await requirePermission("resources.share");
  const id = text(form, "referenceId");
  try {
    await shareReference(getDb(), access, id);
  } catch (error) {
    redirect(`${referencePage(id)}?share=${growthNotice(error)}`);
  }
  revalidatePath("/admin/concepts/library");
  redirect(`${referencePage(id)}?share=shared`);
}

export async function withdrawAction(form: FormData) {
  const access = await requirePermission("resources.share");
  const id = text(form, "referenceId");
  try {
    await withdrawShared(getDb(), access, text(form, "sharedId"));
  } catch (error) {
    redirect(`${referencePage(id)}?share=${growthNotice(error)}`);
  }
  revalidatePath("/admin/concepts/library");
  redirect(`${referencePage(id)}?share=withdrawn`);
}

export async function copyAction(form: FormData) {
  const access = await requirePermission("references.manage");
  let referenceId = "";
  try {
    ({ referenceId } = await copySharedResource(
      getDb(),
      access,
      text(form, "sharedId"),
    ));
  } catch (error) {
    redirect(`/admin/concepts/library?notice=${growthNotice(error)}`);
  }
  revalidatePath("/admin/concepts/references");
  redirect(`${referencePage(referenceId)}?share=copied`);
}
