"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  archiveLearningItem,
  createLearningItem,
  parseLearningGroupKey,
  publishLearningItem,
  type LearningGroup,
} from "@/modules/learning";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { homeworkFailureState } from "./failure";

/**
 * Homework and resource actions (Phase 23B.1). The permission first, then the form's plain values and the uploaded
 * bytes to the services, which check the teacher's groups, the branch and the file again. The institute and the
 * person come from the session.
 */
const m = messages.homework;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

export async function createItemAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("homework.read");
  let id: string;
  try {
    const groups = form
      .getAll("groups")
      .map((v) => (typeof v === "string" ? parseLearningGroupKey(v) : null))
      .filter((g): g is LearningGroup => g !== null);
    const upload = form.get("file");
    const file =
      upload instanceof File && upload.size > 0
        ? {
            name: upload.name,
            bytes: new Uint8Array(await upload.arrayBuffer()),
          }
        : null;
    ({ id } = await createLearningItem(
      getDb(),
      getStorage(),
      access,
      {
        kind: text(form, "kind") === "resource" ? "resource" : "homework",
        title: text(form, "title"),
        body: text(form, "body"),
        dueOn: text(form, "dueOn"),
        subjectId: text(form, "subjectId"),
        groups,
        publish: form.get("publish") === "on",
      },
      file,
    ));
  } catch (error) {
    return homeworkFailureState(error, form);
  }
  revalidatePath("/admin/homework", "layout");
  redirect(`/admin/homework/${id}`);
}

export async function publishItemAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("homework.read");
  try {
    await publishLearningItem(getDb(), access, text(form, "itemId"));
  } catch (error) {
    return homeworkFailureState(error, form);
  }
  revalidatePath("/admin/homework", "layout");
  return successState(m.published);
}

export async function archiveItemAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("homework.read");
  try {
    await archiveLearningItem(getDb(), access, text(form, "itemId"));
  } catch (error) {
    return homeworkFailureState(error, form);
  }
  revalidatePath("/admin/homework", "layout");
  return successState(m.archived);
}
