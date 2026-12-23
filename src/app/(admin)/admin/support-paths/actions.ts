"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { EducationAiBudgetError } from "@/modules/education/ai";
import { ActivityNotFoundError } from "@/modules/education/activities";
import {
  addSupportStep,
  archiveSupportPath,
  checkSupportOutcomes,
  decideSuggestion,
  draftStepGuidance,
  proposeSupport,
  removeSupportStep,
  reviewSupportPath,
  setStepGuidance,
  startSupportPath,
  SupportError,
} from "@/modules/education/support";
import { requirePermission } from "@/modules/identity-access/context";

/** Support path and suggestion actions (Phase 71). Every service checks the concept, class and permission again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof SupportError || error instanceof EducationAiBudgetError)
    return error.message;
  if (error instanceof ActivityNotFoundError) return "Not found.";
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const pathPage = (pathId: string, outcome: string) =>
  `/admin/support-paths/${encodeURIComponent(pathId)}?outcome=${encodeURIComponent(outcome)}`;

export async function startPathAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  let target: string;
  try {
    const { id } = await startSupportPath(
      getDb(),
      access,
      value(form, "conceptId"),
    );
    target = pathPage(id, "saved");
  } catch (error) {
    target = `/admin/support-paths?outcome=${encodeURIComponent(failure(error))}`;
  }
  redirect(target);
}

async function onPath(
  form: FormData,
  run: (pathId: string) => Promise<unknown>,
  done = "saved",
) {
  await requirePermission("activities.manage");
  const pathId = value(form, "pathId");
  let outcome = done;
  try {
    const result = await run(pathId);
    if (result && typeof result === "object" && "drafted" in result)
      outcome = `drafted:${String((result as { drafted: number }).drafted)}`;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(pathPage(pathId, outcome));
}

export async function addStepAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) =>
    addSupportStep(getDb(), access, {
      pathId,
      kind: value(form, "kind") as "worked_example",
      activityId: value(form, "activityId"),
      guidance: value(form, "guidance"),
    }),
  );
}

export async function removeStepAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) =>
    removeSupportStep(getDb(), access, {
      pathId,
      stepId: value(form, "stepId"),
    }),
  );
}

export async function guidanceAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) =>
    setStepGuidance(getDb(), access, {
      pathId,
      stepId: value(form, "stepId"),
      guidance: value(form, "guidance"),
    }),
  );
}

export async function draftGuidanceAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) => draftStepGuidance(getDb(), access, pathId));
}

export async function reviewPathAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) => reviewSupportPath(getDb(), access, pathId));
}

export async function archivePathAction(form: FormData): Promise<void> {
  const access = await requirePermission("activities.manage");
  await onPath(form, (pathId) => archiveSupportPath(getDb(), access, pathId));
}

const suggestionsPage = (group: string, concept: string, outcome: string) =>
  `/admin/support-paths/suggestions?group=${encodeURIComponent(group)}&concept=${encodeURIComponent(concept)}&outcome=${encodeURIComponent(outcome)}`;

export async function proposeAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  const groupKey = value(form, "groupKey");
  const conceptId = value(form, "conceptId");
  let outcome: string;
  try {
    const r = await proposeSupport(getDb(), access, { groupKey, conceptId });
    outcome = r.noPath ? "no-path" : `proposed:${r.proposed}`;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(suggestionsPage(groupKey, conceptId, outcome));
}

export async function outcomesAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  const groupKey = value(form, "groupKey");
  const conceptId = value(form, "conceptId");
  let outcome: string;
  try {
    const r = await checkSupportOutcomes(getDb(), access, {
      groupKey,
      conceptId,
    });
    outcome = `outcomes:${r.recorded}`;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(suggestionsPage(groupKey, conceptId, outcome));
}

export async function decideAction(form: FormData): Promise<void> {
  const access = await requirePermission("insights.record");
  const groupKey = value(form, "groupKey");
  const conceptId = value(form, "conceptId");
  let outcome = "saved";
  try {
    const other = value(form, "otherReason");
    await decideSuggestion(getDb(), access, {
      groupKey,
      suggestionId: value(form, "suggestionId"),
      decision: value(form, "decision") as "accept",
      stepId: value(form, "stepId") || undefined,
      note: value(form, "note"),
      otherReason: other ? (other as "language") : null,
    });
  } catch (error) {
    outcome = failure(error);
  }
  redirect(suggestionsPage(groupKey, conceptId, outcome));
}
