"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  enterAttemptsInBulk,
  setRetentionMonths,
  writeTeacherComment,
} from "@/modules/education/practice";
import { practiceNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";

/**
 * Practice actions for staff (Phase 62, ADR-0067). The permission first; the services check the feature switch, the
 * class and the teacher's scope again. The institute and the person come from the session, never the form.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

export async function enterAnswersAction(form: FormData) {
  const access = await requirePermission("practice.enter");
  const activityId = text(form, "activityId");
  const group = text(form, "group");
  const back = `/admin/practice/${encodeURIComponent(activityId)}?group=${encodeURIComponent(group)}`;
  // Boxes are named a:<enrollmentId>:<question number>.
  const rows = new Map<string, string[]>();
  const size = Number.parseInt(text(form, "questionCount"), 10) || 0;
  for (const [name, value] of form.entries()) {
    const match = /^a:([0-9a-f-]{36}):(\d+)$/.exec(name);
    if (!match || typeof value !== "string") continue;
    const list = rows.get(match[1]!) ?? Array<string>(size).fill("");
    const at = Number(match[2]);
    if (at < size) list[at] = value;
    rows.set(match[1]!, list);
  }
  let result;
  try {
    result = await enterAttemptsInBulk(getDb(), access, {
      activityId,
      groupKey: group,
      batchKey: text(form, "batchKey"),
      rows: [...rows].map(([enrollmentId, responses]) => ({
        enrollmentId,
        responses,
      })),
    });
  } catch (error) {
    redirect(`${back}&notice=${practiceNotice(error)}`);
  }
  revalidatePath("/admin/practice");
  redirect(
    `${back}&created=${result.created}&already=${result.alreadyEntered}&blank=${result.skippedBlank}`,
  );
}

export async function commentAction(form: FormData) {
  const access = await requirePermission("practice.enter");
  const back = `/admin/practice/${encodeURIComponent(text(form, "activityId"))}?group=${encodeURIComponent(text(form, "group"))}`;
  try {
    await writeTeacherComment(
      getDb(),
      access,
      text(form, "attemptId"),
      text(form, "comment"),
    );
  } catch (error) {
    redirect(`${back}&notice=${practiceNotice(error)}`);
  }
  redirect(`${back}&commented=1`);
}

export async function setRetentionAction(form: FormData) {
  const access = await requirePermission("practice.configure");
  const raw = text(form, "months").trim();
  const months = raw === "" ? null : Number(raw);
  try {
    await setRetentionMonths(getDb(), access, months);
  } catch (error) {
    redirect(`/admin/practice/settings?notice=${practiceNotice(error)}`);
  }
  redirect("/admin/practice/settings?saved=1");
}
