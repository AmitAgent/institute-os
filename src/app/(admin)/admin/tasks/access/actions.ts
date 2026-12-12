"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { failureState } from "@/modules/organisation/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  GrantError,
  grantPermission,
  revokeGrant,
} from "@/modules/tasks-approvals/grants";

/** Temporary access actions (Phase 27A.2): `roles.manage` (owner), checked again by the services. Nothing logs. */
const m = messages.grants;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

const grantFailure = (error: unknown, form: FormData): FormState =>
  error instanceof GrantError
    ? {
        status: "error",
        message: m.errors[error.reason],
        fieldErrors: {},
        values: {},
      }
    : failureState(error, form);

export async function grantAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("roles.manage");
  try {
    await grantPermission(getDb(), access, {
      membershipId: text(form, "membershipId"),
      permission: text(form, "permission"),
      days: text(form, "days"),
      reason: text(form, "reason"),
      resourceType: text(form, "resourceType") as "",
      resourceId: text(form, "resourceId"),
      taskId: text(form, "taskId"),
    });
  } catch (error) {
    return grantFailure(error, form);
  }
  revalidatePath("/admin/tasks/access");
  return successState(m.given);
}

export async function revokeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("roles.manage");
  try {
    await revokeGrant(getDb(), access, text(form, "grantId"));
  } catch (error) {
    return grantFailure(error, form);
  }
  revalidatePath("/admin/tasks/access");
  return successState(m.revoked);
}
