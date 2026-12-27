"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  addLessonConcepts,
  conceptLines,
  confirmLessonRecord,
  correctLessonRecord,
  recordLesson,
  removeLessonConcept,
  reviewLessonConcept,
  reviewLessonRecord,
  structureLessonNote,
  updateLessonDraft,
} from "@/modules/education/lessons";
import {
  attachReference,
  detachReference,
} from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { screenFailureState } from "@/modules/operations/failure";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/**
 * Lesson record actions (Phase 59, ADR-0064). `lessons.record` (or `lessons.review`) first; the services check the
 * feature switch, the teacher's group and day, and the record's owner again. The institute and the person come from
 * the session, never the form.
 */
const m = messages.lessons;
const text = (form: FormData, key: string) => formText(form, key) ?? "";
const refresh = (id?: string) => {
  revalidatePath("/admin/lessons");
  if (id) revalidatePath(`/admin/lessons/${id}`);
};

export async function recordLessonAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  let id: string;
  try {
    const pair = text(form, "pair");
    const [groupKey, subjectId] = pair
      ? pair.split("|")
      : [text(form, "groupKey"), text(form, "subjectId")];
    ({ id } = await recordLesson(getDb(), access, {
      groupKey: groupKey ?? "",
      subjectId: subjectId ?? "",
      taughtOn: text(form, "taughtOn") || undefined,
      slotId: text(form, "slotId") || undefined,
      unitId: text(form, "unitId") || undefined,
      note: text(form, "note"),
      language: text(form, "language") as "en",
      concepts: conceptLines(text(form, "concepts")),
    }));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh();
  redirect(`/admin/lessons/${id}`);
}

export async function updateDraftAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const id = text(form, "recordId");
  try {
    await updateLessonDraft(getDb(), access, id, {
      note: text(form, "note"),
      language: text(form, "language") as "en",
      unitId: text(form, "unitId") || undefined,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(m.draftSaved);
}

export async function addConceptsAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const id = text(form, "recordId");
  try {
    await addLessonConcepts(
      getDb(),
      access,
      id,
      conceptLines(text(form, "concepts")),
    );
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(m.added);
}

export async function removeConceptAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  try {
    await removeLessonConcept(getDb(), access, text(form, "conceptId"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(text(form, "recordId"));
  return successState(m.draftSaved);
}

export async function reviewConceptAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const decision = text(form, "decision") === "reject" ? "reject" : "accept";
  try {
    await reviewLessonConcept(getDb(), access, text(form, "conceptId"), {
      decision,
      title: decision === "accept" ? text(form, "title") : undefined,
      description:
        decision === "accept" ? text(form, "description") : undefined,
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(text(form, "recordId"));
  return successState(decision === "accept" ? m.draftSaved : m.rejected);
}

export async function structureNoteAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const id = text(form, "recordId");
  let added = 0;
  try {
    ({ added } = await structureLessonNote(getDb(), access, id));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(fill(m.structured, { added }));
}

export async function confirmLessonAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const id = text(form, "recordId");
  let result: Awaited<ReturnType<typeof confirmLessonRecord>>;
  try {
    result = await confirmLessonRecord(getDb(), access, id, {
      progress: (text(form, "progress") || "none") as "none",
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  revalidatePath("/admin/timetable", "layout");
  return successState(
    result.progressUpdated
      ? m.progressUpdated
      : result.progressRefused
        ? m.progressRefused
        : m.confirmed,
  );
}

export async function correctLessonAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  const id = text(form, "recordId");
  try {
    await correctLessonRecord(getDb(), access, id, {
      note: text(form, "note"),
      language: text(form, "language") as "en",
      unitId: text(form, "unitId") || undefined,
      concepts: conceptLines(text(form, "concepts")),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(m.corrected);
}

export async function reviewLessonAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.review");
  const id = text(form, "recordId");
  try {
    await reviewLessonRecord(getDb(), access, id, text(form, "note"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(id);
  return successState(m.reviewSaved);
}

export async function attachReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  try {
    await attachReference(getDb(), access, text(form, "lessonConceptId"), {
      referenceId: text(form, "referenceId"),
      pages: text(form, "pages"),
    });
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(text(form, "recordId"));
  return successState(m.attached);
}

export async function detachReferenceAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("lessons.record");
  try {
    await detachReference(getDb(), access, text(form, "attachmentId"));
  } catch (error) {
    return screenFailureState(error, form);
  }
  refresh(text(form, "recordId"));
  return successState(m.draftSaved);
}
