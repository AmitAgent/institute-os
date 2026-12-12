"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { UploadRejectedError } from "@/modules/files/files";
import { requirePermission } from "@/modules/identity-access/context";
import { failureState } from "@/modules/organisation/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  attachToTask,
  cancelTask,
  completeTask,
  createTask,
  reassignTask,
  reviewTask,
  startTask,
  TaskError,
} from "@/modules/tasks-approvals/tasks";

/**
 * Task actions (Phase 27A.1). Thin: the admin portal first, then plain values to the services, which decide who may do
 * what (assignee or manager) inside a locked transaction. Nothing here logs.
 */
const m = messages.tasks;

function taskFailure(error: unknown, form: FormData): FormState {
  if (error instanceof TaskError)
    return {
      status: "error",
      message: m.errors[error.reason],
      fieldErrors:
        error.reason === "assignee"
          ? { assigneeMembershipId: m.errors.assignee }
          : error.reason === "branch"
            ? { branchId: m.errors.branch }
            : error.reason === "resource"
              ? { resourceId: m.errors.resource }
              : {},
      values: {},
    };
  if (error instanceof UploadRejectedError)
    return {
      status: "error",
      message: error.message,
      fieldErrors: { file: error.message },
      values: {},
    };
  return failureState(error, form);
}

const text = (form: FormData, name: string) => formText(form, name) ?? "";
const after = (taskId: string) => {
  revalidatePath("/admin/tasks", "layout");
  revalidatePath(`/admin/tasks/${taskId}`);
};

export async function createTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("tasks.manage");
  let id: string;
  try {
    ({ id } = await createTask(getDb(), access, {
      title: text(form, "title"),
      description: text(form, "description"),
      assigneeMembershipId: text(form, "assigneeMembershipId"),
      branchId: text(form, "branchId"),
      dueOn: text(form, "dueOn"),
      priority: (text(form, "priority") || "normal") as "normal",
      requiresReview: form.get("requiresReview") === "on",
      resourceType: text(form, "resourceType") as "",
      resourceId: text(form, "resourceId"),
    }));
  } catch (error) {
    return taskFailure(error, form);
  }
  revalidatePath("/admin/tasks", "layout");
  redirect(`/admin/tasks/${id}`);
}

export async function startTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  const id = text(form, "taskId");
  try {
    await startTask(getDb(), access, id);
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}

export async function completeTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  const id = text(form, "taskId");
  try {
    await completeTask(getDb(), access, id, text(form, "note"));
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}

export async function reviewTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("tasks.manage");
  const id = text(form, "taskId");
  try {
    await reviewTask(
      getDb(),
      access,
      id,
      text(form, "decision") === "accept" ? "accept" : "reopen",
      text(form, "comment"),
    );
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}

export async function cancelTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("tasks.manage");
  const id = text(form, "taskId");
  try {
    await cancelTask(getDb(), access, id);
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}

export async function reassignTaskAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("tasks.manage");
  const id = text(form, "taskId");
  try {
    await reassignTask(getDb(), access, id, text(form, "assigneeMembershipId"));
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}

export async function attachTaskFileAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.admin.access");
  const id = text(form, "taskId");
  const upload = form.get("file");
  if (!(upload instanceof File) || upload.size === 0)
    return {
      status: "error",
      message: "Choose a file.",
      fieldErrors: { file: "Choose a file." },
      values: {},
    };
  try {
    await attachToTask(getDb(), getStorage(), access, id, {
      name: upload.name,
      bytes: new Uint8Array(await upload.arrayBuffer()),
    });
  } catch (error) {
    return taskFailure(error, form);
  }
  after(id);
  return successState(m.saved);
}
