"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  confirmParentUpdate,
  createParentUpdate,
  deleteParentUpdateDraft,
  editParentUpdate,
  ParentUpdateError,
  saveTypeSetting,
  sendParentUpdate,
  withdrawParentUpdate,
} from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";

/** Parent update actions (Phase 73). Every service checks the permission, the switch and the student again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof ParentUpdateError) return error.message;
  if (error instanceof FeatureOffError) return messages.parentUpdates.off;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const page = (id: string, outcome: string) =>
  `/admin/parent-updates/${encodeURIComponent(id)}?outcome=${encodeURIComponent(outcome)}`;

export async function createUpdateAction(form: FormData): Promise<void> {
  const access = await requirePermission("parent_updates.write");
  let target: string;
  try {
    const { id } = await createParentUpdate(getDb(), access, {
      studentId: value(form, "studentId"),
      type: value(form, "type") as never,
      body: value(form, "body"),
      howToHelp: value(form, "howToHelp"),
    });
    target = page(id, messages.parentUpdates.saved);
  } catch (error) {
    target = `/admin/parent-updates/new?student=${encodeURIComponent(value(form, "studentId"))}&outcome=${encodeURIComponent(failure(error))}`;
  }
  redirect(target);
}

async function onUpdate(
  form: FormData,
  run: (id: string) => Promise<string | void>,
): Promise<void> {
  await requirePermission("parent_updates.write");
  const id = value(form, "updateId");
  let target: string;
  try {
    const done = await run(id);
    target =
      done === "deleted"
        ? "/admin/parent-updates"
        : page(id, done ?? messages.parentUpdates.saved);
  } catch (error) {
    target = page(id, failure(error));
  }
  redirect(target);
}

export async function editUpdateAction(form: FormData) {
  const access = await requirePermission("parent_updates.write");
  await onUpdate(form, (id) =>
    editParentUpdate(getDb(), access, id, {
      body: value(form, "body"),
      howToHelp: value(form, "howToHelp"),
    }),
  );
}

export async function confirmUpdateAction(form: FormData) {
  const access = await requirePermission("parent_updates.write");
  await onUpdate(form, (id) => confirmParentUpdate(getDb(), access, id));
}

export async function deleteUpdateAction(form: FormData) {
  const access = await requirePermission("parent_updates.write");
  await onUpdate(form, async (id) => {
    await deleteParentUpdateDraft(getDb(), access, id);
    return "deleted";
  });
}

export async function sendUpdateAction(form: FormData) {
  const access = await requirePermission("parent_updates.write");
  await onUpdate(form, async (id) => {
    const r = await sendParentUpdate(getDb(), access, id);
    return messages.parentUpdates.sentResult
      .replace("{queued}", String(r.queued))
      .replace("{skipped}", String(r.skipped))
      .replace("{already}", String(r.already));
  });
}

export async function withdrawUpdateAction(form: FormData) {
  const access = await requirePermission("parent_updates.write");
  await onUpdate(form, (id) =>
    withdrawParentUpdate(getDb(), access, id, value(form, "reason")),
  );
}

export async function saveTypeSettingAction(form: FormData) {
  const access = await requirePermission("parent_updates.manage");
  let outcome: string;
  try {
    await saveTypeSetting(getDb(), access, {
      type: value(form, "type") as never,
      enabled: value(form, "enabled") === "on",
      minDaysBetween: value(form, "minDaysBetween") as never,
      language: value(form, "language") as never,
    });
    outcome = messages.parentUpdates.saved;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(
    `/admin/parent-updates/settings?outcome=${encodeURIComponent(outcome)}`,
  );
}
