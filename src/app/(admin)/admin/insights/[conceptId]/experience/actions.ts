"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import {
  archiveCreativeTask,
  createCreativeTask,
  recordCreativeResult,
  setChoiceSet,
} from "@/modules/education/experience";
import { ExperienceError } from "@/modules/education/experience-family";
import { requirePermission } from "@/modules/identity-access/context";

/** Choice and creative task actions (Phase 72). Every service checks the class, concept and permission again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

async function run(form: FormData, work: () => Promise<unknown>) {
  const groupKey = value(form, "groupKey");
  const conceptId = value(form, "conceptId");
  let outcome = "saved";
  try {
    await work();
  } catch (error) {
    if (error instanceof ExperienceError) outcome = error.message;
    else if (error instanceof ZodError)
      outcome = error.issues[0]?.message ?? "Check the form.";
    else throw error;
  }
  redirect(
    `/admin/insights/${encodeURIComponent(conceptId)}/experience?group=${encodeURIComponent(groupKey)}&outcome=${encodeURIComponent(outcome)}`,
  );
}

export async function choiceAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    setChoiceSet(getDb(), access, {
      groupKey: value(form, "groupKey"),
      conceptId: value(form, "conceptId"),
      activityIds: form
        .getAll("activityIds")
        .filter((v): v is string => typeof v === "string"),
    }),
  );
}

export async function taskAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    createCreativeTask(getDb(), access, {
      groupKey: value(form, "groupKey"),
      conceptId: value(form, "conceptId"),
      kind: value(form, "kind") as "draw",
      title: value(form, "title"),
      instructions: value(form, "instructions"),
    }),
  );
}

export async function archiveTaskAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    archiveCreativeTask(getDb(), access, {
      groupKey: value(form, "groupKey"),
      taskId: value(form, "taskId"),
    }),
  );
}

export async function resultAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    recordCreativeResult(getDb(), access, {
      groupKey: value(form, "groupKey"),
      taskId: value(form, "taskId"),
      enrollmentId: value(form, "enrollmentId"),
      result: value(form, "result") as "reviewed",
      comment: value(form, "comment"),
    }),
  );
}
