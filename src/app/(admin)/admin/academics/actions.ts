"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  archiveAcademicYear,
  archiveSchoolClass,
  archiveSchoolSection,
  archiveSubject,
  copySectionsToYear,
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  createSubject,
  renameSchoolSection,
  restoreAcademicYear,
  restoreSchoolClass,
  restoreSchoolSection,
  restoreSubject,
  setClassSubjects,
  updateAcademicYear,
  updateSchoolClass,
  updateSubject,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { academicsFailureState } from "./failure";

/**
 * Academics actions (Phase 12B). Every action starts with requirePermission, then the service checks again
 * (permission, branch scope, this institute's rows only). The institute is never taken from the form, and ids that
 * arrive from the form are only ever looked up inside the institute the server resolved.
 */
const m = messages.academics;
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};
/** An optional whole number: empty means "not given". Anything else is passed on so the validator can say what is wrong. */
const optionalNumber = (form: FormData, key: string) => {
  const value = text(form, key)?.trim();
  return value === undefined || value === "" ? undefined : Number(value);
};
const refresh = () => revalidatePath("/admin", "layout");

const yearFields = (form: FormData) => ({
  name: text(form, "name") ?? "",
  startsOn: text(form, "startsOn") ?? "",
  endsOn: text(form, "endsOn") ?? "",
});

export async function createYearAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await createAcademicYear(getDb(), access, yearFields(form));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.yearSaved);
}

export async function updateYearAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await updateAcademicYear(
      getDb(),
      access,
      text(form, "yearId") ?? "",
      yearFields(form),
    );
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.yearSaved);
}

export async function archiveYearAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveAcademicYear(getDb(), access, text(form, "yearId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.archivedDone);
}

export async function restoreYearAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreAcademicYear(getDb(), access, text(form, "yearId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.restoredDone);
}

export async function createClassAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await createSchoolClass(getDb(), access, {
      branchProgramId: text(form, "branchProgramId") ?? "",
      name: text(form, "name") ?? "",
      sortOrder: optionalNumber(form, "sortOrder"),
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.classSaved);
}

export async function setClassSubjectsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await setClassSubjects(
      getDb(),
      access,
      text(form, "classId") ?? "",
      form
        .getAll("subjectId")
        .filter((v): v is string => typeof v === "string"),
    );
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.classSubjectsSaved);
}

export async function updateClassAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await updateSchoolClass(getDb(), access, text(form, "classId") ?? "", {
      name: text(form, "name") ?? "",
      sortOrder: optionalNumber(form, "sortOrder"),
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.classSaved);
}

export async function archiveClassAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveSchoolClass(getDb(), access, text(form, "classId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.archivedDone);
}

export async function restoreClassAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreSchoolClass(getDb(), access, text(form, "classId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.restoredDone);
}

export async function createSectionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await createSchoolSection(getDb(), access, {
      classId: text(form, "classId") ?? "",
      academicYearId: text(form, "academicYearId") ?? "",
      name: text(form, "name") ?? "",
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.sectionSaved);
}

export async function renameSectionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await renameSchoolSection(getDb(), access, text(form, "sectionId") ?? "", {
      name: text(form, "name") ?? "",
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.sectionSaved);
}

export async function archiveSectionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveSchoolSection(getDb(), access, text(form, "sectionId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.archivedDone);
}

export async function restoreSectionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreSchoolSection(getDb(), access, text(form, "sectionId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.restoredDone);
}

export async function copySectionsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  let result;
  try {
    result = await copySectionsToYear(getDb(), access, {
      fromYearId: text(form, "fromYearId") ?? "",
      toYearId: text(form, "toYearId") ?? "",
    });
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(
    `${m.copyDone} ${m.copyResult
      .replace("{created}", String(result.created))
      .replace("{existing}", String(result.existing))
      .replace("{unavailable}", String(result.unavailable))}`,
  );
}

export async function createSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await createSubject(getDb(), access, {
      branchProgramId: text(form, "branchProgramId") ?? "",
      name: text(form, "name") ?? "",
      sortOrder: optionalNumber(form, "sortOrder"),
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.subjectSaved);
}

export async function updateSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await updateSubject(getDb(), access, text(form, "subjectId") ?? "", {
      name: text(form, "name") ?? "",
      sortOrder: optionalNumber(form, "sortOrder"),
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.subjectSaved);
}

export async function archiveSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveSubject(getDb(), access, text(form, "subjectId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.archivedDone);
}

export async function restoreSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreSubject(getDb(), access, text(form, "subjectId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.restoredDone);
}
