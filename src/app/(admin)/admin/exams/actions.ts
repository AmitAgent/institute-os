"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  addDemoGradeScale,
  addPaper,
  approveMarkSheet,
  archiveExamination,
  correctMark,
  publishMarkSheet,
  submitMarkSheet,
  bandsFromText,
  createExamination,
  createGradeScale,
  markEntriesFromForm,
  MarkSheetUnavailableError,
  openMarkSheet,
  parseSheetGroupKey,
  removePaper,
  saveDraftMarks,
  updateExamination,
  updatePaper,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { examFailureState } from "./failure";

/**
 * Examination setup actions (Phase 22A.1). The permission first, then plain text from the form to the services, which
 * check branches and every id again. The institute and the person come from the session.
 */
const m = messages.exams;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const done = (message: string) => {
  revalidatePath("/admin/exams", "layout");
  return successState(message);
};

export async function addDemoScaleAction(): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await addDemoGradeScale(getDb(), access);
  } catch (error) {
    return examFailureState(error);
  }
  return done(m.demoAdded);
}

export async function createScaleAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await createGradeScale(getDb(), access, {
      name: text(form, "name"),
      passPercent: text(form, "passPercent"),
      bands: bandsFromText(text(form, "bands")),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.scaleSaved);
}

export async function createExamAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  const kind = text(form, "kind") === "coaching" ? "coaching" : "school";
  let id: string;
  try {
    ({ id } = await createExamination(getDb(), access, {
      kind,
      category: text(form, "category"),
      name: text(form, "name"),
      classId:
        kind === "school" ? text(form, "classId") || undefined : undefined,
      academicYearId:
        kind === "school"
          ? text(form, "academicYearId") || undefined
          : undefined,
      batchId:
        kind === "coaching" ? text(form, "batchId") || undefined : undefined,
      gradeScaleId: text(form, "gradeScaleId"),
      startsOn: text(form, "startsOn"),
      endsOn: text(form, "endsOn"),
    }));
  } catch (error) {
    return examFailureState(error, form);
  }
  revalidatePath("/admin/exams", "layout");
  redirect(`/admin/exams/${id}`);
}

export async function updateExamAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await updateExamination(getDb(), access, text(form, "examId"), {
      category: text(form, "category"),
      name: text(form, "name"),
      gradeScaleId: text(form, "gradeScaleId"),
      startsOn: text(form, "startsOn"),
      endsOn: text(form, "endsOn"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.examSaved);
}

export async function archiveExamAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await archiveExamination(getDb(), access, text(form, "examId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.examArchived);
}

export async function addPaperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await addPaper(getDb(), access, text(form, "examId"), {
      subjectId: text(form, "subjectId"),
      maxMarks: text(form, "maxMarks"),
      passMarks: text(form, "passMarks"),
      heldOn: text(form, "heldOn"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.paperAdded);
}

export async function updatePaperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await updatePaper(getDb(), access, text(form, "paperId"), {
      maxMarks: text(form, "maxMarks"),
      passMarks: text(form, "passMarks"),
      heldOn: text(form, "heldOn"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.paperSaved);
}

export async function removePaperAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await removePaper(getDb(), access, text(form, "paperId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.paperRemoved);
}

// ---------------------------------------------------------------- marks (22A.2)

export async function openSheetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.enter");
  let id: string;
  try {
    const group = parseSheetGroupKey(text(form, "group"));
    if (!group) throw new MarkSheetUnavailableError();
    ({ id } = await openMarkSheet(
      getDb(),
      access,
      text(form, "paperId"),
      group,
    ));
  } catch (error) {
    return examFailureState(error, form);
  }
  redirect(`/admin/exams/sheets/${id}`);
}

export async function saveMarksAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.enter");
  const sheetId = text(form, "sheetId");
  const submit = text(form, "intent") === "submit";
  try {
    const entries = markEntriesFromForm(form);
    if (submit) await submitMarkSheet(getDb(), access, sheetId, entries);
    else await saveDraftMarks(getDb(), access, sheetId, entries);
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(submit ? m.marksSubmitted : m.marksSaved);
}

// ---------------------------------------------------------------- review (22B.2)

export async function approveSheetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.approve");
  try {
    await approveMarkSheet(getDb(), access, text(form, "sheetId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.approved);
}

export async function publishSheetAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  try {
    await publishMarkSheet(getDb(), access, text(form, "sheetId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.published);
}

export async function correctMarkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.read");
  try {
    await correctMark(getDb(), access, {
      markId: text(form, "markId"),
      absent: form.get("absent") === "on",
      // As typed, even with Absent ticked: the service refuses both together rather than dropping a mark silently.
      marks: text(form, "marks"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.corrected);
}
