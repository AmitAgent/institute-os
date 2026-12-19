"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  addObjective,
  addPrerequisite,
  archiveReference,
  authoriseReference,
  createReference,
  publishReference,
  retireObjective,
  retirePrerequisite,
  reviewObjective,
  reviewPrerequisite,
  suggestConceptDetails,
  updateReferenceDraft,
} from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { screenFailureState } from "@/modules/operations/failure";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/**
 * Concept and reference actions (Phase 60, ADR-0065). The permission first; the services check the feature switch,
 * the subject or branch, and the author again. The institute and the person come from the session, never the form.
 */
const m = messages.concepts;
const r = messages.references;
const text = (form: FormData, key: string) => formText(form, key) ?? "";
const fill = (t: string, values: Record<string, string | number>) =>
  t.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const refreshConcept = (id: string) => {
  revalidatePath("/admin/concepts");
  revalidatePath(`/admin/concepts/${id}`);
};
const refreshReference = (id?: string) => {
  revalidatePath("/admin/concepts/references");
  if (id) revalidatePath(`/admin/concepts/references/${id}`);
};

export async function addObjectiveAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  const conceptId = text(form, "conceptId");
  try {
    await addObjective(getDb(), access, conceptId, {
      statement: text(form, "statement"),
      evidenceType: text(form, "evidenceType") as never,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(conceptId);
  return successState(m.added);
}

export async function reviewObjectiveAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  const decision = text(form, "decision") === "reject" ? "reject" : "accept";
  try {
    await reviewObjective(getDb(), access, text(form, "objectiveId"), {
      decision,
      statement: decision === "accept" ? text(form, "statement") : undefined,
      evidenceType:
        decision === "accept"
          ? ((text(form, "evidenceType") || undefined) as never)
          : undefined,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(text(form, "conceptId"));
  return successState(m.added);
}

export async function retireObjectiveAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  try {
    await retireObjective(getDb(), access, text(form, "objectiveId"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(text(form, "conceptId"));
  return successState(m.added);
}

export async function addPrerequisiteAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  const conceptId = text(form, "conceptId");
  try {
    await addPrerequisite(getDb(), access, conceptId, {
      prerequisiteId: text(form, "prerequisiteId"),
      relation: text(form, "relation") as never,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(conceptId);
  return successState(m.added);
}

export async function reviewPrerequisiteAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  try {
    await reviewPrerequisite(
      getDb(),
      access,
      text(form, "linkId"),
      text(form, "decision") === "reject" ? "reject" : "accept",
    );
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(text(form, "conceptId"));
  return successState(m.added);
}

export async function retirePrerequisiteAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  try {
    await retirePrerequisite(getDb(), access, text(form, "linkId"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(text(form, "conceptId"));
  return successState(m.added);
}

export async function suggestConceptAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("concepts.edit");
  const conceptId = text(form, "conceptId");
  let result;
  try {
    result = await suggestConceptDetails(getDb(), access, conceptId);
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshConcept(conceptId);
  return successState(fill(m.suggested, result));
}

const referenceInput = (form: FormData) => ({
  kind: text(form, "kind") as never,
  title: text(form, "title"),
  subjectId: text(form, "subjectId"),
  board: text(form, "board"),
  edition: text(form, "edition"),
  pageFrom: text(form, "pageFrom"),
  pageTo: text(form, "pageTo"),
  url: text(form, "url"),
  learningItemId: text(form, "learningItemId"),
  excerpt: text(form, "excerpt"),
  note: text(form, "note"),
  ownWork: form.get("ownWork") === "on",
});

export async function createReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("references.manage");
  let id: string;
  try {
    ({ id } = await createReference(getDb(), access, referenceInput(form)));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshReference();
  redirect(`/admin/concepts/references/${id}`);
}

export async function updateReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("references.manage");
  const id = text(form, "referenceId");
  try {
    await updateReferenceDraft(getDb(), access, id, referenceInput(form));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshReference(id);
  return successState(r.saved);
}

export async function publishReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("references.manage");
  const id = text(form, "referenceId");
  try {
    await publishReference(getDb(), access, id);
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshReference(id);
  return successState(r.published);
}

export async function archiveReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("references.manage");
  const id = text(form, "referenceId");
  try {
    await archiveReference(getDb(), access, id);
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshReference(id);
  return successState(r.archived);
}

export async function authoriseReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("references.authorise");
  const id = text(form, "referenceId");
  try {
    await authoriseReference(getDb(), access, id, {
      use: text(form, "use") as never,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refreshReference(id);
  return successState(r.authorised);
}
