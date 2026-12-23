"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  addSuggestedBands,
  approveActivity,
  archiveActivity,
  assignActivity,
  createActivity,
  createAgeBand,
  createTemplate,
  draftActivity,
  publishActivity,
  setBandQuestionTypes,
  setGroupBand,
  unassignActivity,
  updateActivity,
} from "@/modules/education/activities";
import type { QuestionType } from "@/lib/db/schema/activities";
import { requirePermission } from "@/modules/identity-access/context";
import { screenFailureState } from "@/modules/operations/failure";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/**
 * Learning activity actions (Phase 61, ADR-0066). The permission first; the services check the feature switch, the
 * concept, the age band and the class again. The institute and the person come from the session, never the form.
 */
const m = messages.activities;
const text = (form: FormData, key: string) => formText(form, key) ?? "";
const body = (form: FormData) => {
  const v = form.get("body");
  return typeof v === "string" ? v : "";
};
const refresh = (id?: string) => {
  revalidatePath("/admin/activities");
  if (id) revalidatePath(`/admin/activities/${id}`);
};

export async function createActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  let id: string;
  try {
    ({ id } = await createActivity(getDb(), access, {
      conceptId: text(form, "conceptId"),
      objectiveId: text(form, "objectiveId"),
      type: text(form, "type") as never,
      bandId: text(form, "bandId"),
      language: text(form, "language") as never,
      title: text(form, "title"),
      body: body(form),
      templateId: text(form, "templateId"),
    }));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh();
  redirect(`/admin/activities/${id}`);
}

export async function draftActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  let id: string;
  try {
    ({ id } = await draftActivity(getDb(), access, {
      conceptId: text(form, "conceptId"),
      objectiveId: text(form, "objectiveId"),
      type: text(form, "type") as never,
      bandId: text(form, "bandId"),
      language: text(form, "language") as never,
      referenceIds: form
        .getAll("referenceIds")
        .filter((v): v is string => typeof v === "string"),
    }));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh();
  redirect(`/admin/activities/${id}`);
}

export async function updateActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  const id = text(form, "activityId");
  try {
    await updateActivity(getDb(), access, id, {
      title: text(form, "title"),
      objectiveId: text(form, "objectiveId"),
      language: text(form, "language") as never,
      body: body(form),
      offlineAlternative: text(form, "offlineAlternative"),
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(m.saved);
}

const simple =
  (
    run: (
      access: Awaited<ReturnType<typeof requirePermission>>,
      form: FormData,
    ) => Promise<void>,
    done: string,
  ) =>
  async (
    form: FormData,
    access: Awaited<ReturnType<typeof requirePermission>>,
  ) => {
    try {
      await run(access, form);
    } catch (error) {
      return screenFailureState(error, form);
    }
    refresh(text(form, "activityId"));
    return successState(done);
  };

export async function approveActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  return simple(
    (a, f) => approveActivity(getDb(), a, text(f, "activityId")),
    m.approved,
  )(form, access);
}

export async function publishActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  return simple(
    (a, f) => publishActivity(getDb(), a, text(f, "activityId")),
    m.published,
  )(form, access);
}

export async function archiveActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  return simple(
    (a, f) => archiveActivity(getDb(), a, text(f, "activityId")),
    m.archived,
  )(form, access);
}

export async function assignActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  return simple(
    (a, f) =>
      assignActivity(getDb(), a, text(f, "activityId"), text(f, "groupKey")),
    m.assigned,
  )(form, access);
}

export async function unassignActivityAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  return simple(
    (a, f) =>
      unassignActivity(getDb(), a, text(f, "activityId"), text(f, "groupKey")),
    m.saved,
  )(form, access);
}

export async function saveTemplateAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.manage");
  try {
    await createTemplate(getDb(), access, {
      type: text(form, "type") as never,
      name: text(form, "name"),
      body: body(form),
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/activities/new");
  return successState(m.templateSaved);
}

const types = (form: FormData) =>
  form
    .getAll("types")
    .filter((v): v is string => typeof v === "string") as QuestionType[];

export async function suggestBandsAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.configure");
  try {
    await addSuggestedBands(getDb(), access);
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/activities/bands");
  return successState(m.suggestedDone);
}

export async function createBandAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.configure");
  try {
    await createAgeBand(getDb(), access, {
      name: text(form, "name"),
      minAge: text(form, "minAge"),
      maxAge: text(form, "maxAge"),
      questionTypes: types(form),
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/activities/bands");
  return successState(m.bandAdded);
}

export async function setBandTypesAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.configure");
  try {
    await setBandQuestionTypes(
      getDb(),
      access,
      text(form, "bandId"),
      types(form),
    );
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/activities/bands");
  return successState(m.typesSaved);
}

export async function setGroupBandAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("activities.configure");
  try {
    await setGroupBand(
      getDb(),
      access,
      text(form, "groupKey"),
      text(form, "bandId"),
    );
  } catch (error) {
    return screenFailureState(error, form);
  }
  revalidatePath("/admin/activities/bands");
  return successState(m.bandSet);
}
