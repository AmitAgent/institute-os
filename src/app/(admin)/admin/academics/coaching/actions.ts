"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  archiveBatch,
  archiveCourse,
  createBatch,
  createCourse,
  linkSubjectToCourse,
  parseSlotLines,
  renameCourse,
  restoreBatch,
  restoreCourse,
  unlinkSubjectFromCourse,
  updateBatch,
} from "@/modules/academics-coaching";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { academicsFailureState } from "../failure";

/**
 * Coaching actions (Phase 13A). Every action starts with requirePermission, then the service checks again
 * (permission, branch scope, this institute's rows only). The institute is never taken from the form.
 */
const m = messages.coaching;
const common = messages.academics;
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

const typed = (form: FormData) => {
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
};

/** The timing text as slots, or the form state to show when a line cannot be read. */
function readSlots(form: FormData) {
  const parsed = parseSlotLines(text(form, "slots") ?? "");
  if (parsed.ok) {
    if (parsed.slots.length === 0) {
      return {
        failure: {
          status: "error",
          message: m.timingsRequired,
          fieldErrors: { slots: m.timingsRequired },
          values: typed(form),
        } satisfies FormState,
      };
    }
    return { slots: parsed.slots };
  }
  const message = m.timingsLine
    .replace("{line}", String(parsed.line))
    .replace("{problem}", parsed.problem);
  return {
    failure: {
      status: "error",
      message,
      fieldErrors: { slots: message },
      values: typed(form),
    } satisfies FormState,
  };
}

export async function createCourseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await createCourse(getDb(), access, {
      branchProgramId: text(form, "branchProgramId") ?? "",
      name: text(form, "name") ?? "",
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.courseSaved);
}

export async function renameCourseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await renameCourse(getDb(), access, text(form, "courseId") ?? "", {
      name: text(form, "name") ?? "",
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.courseSaved);
}

export async function archiveCourseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveCourse(getDb(), access, text(form, "courseId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(common.archivedDone);
}

export async function restoreCourseAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreCourse(getDb(), access, text(form, "courseId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(common.restoredDone);
}

export async function linkSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await linkSubjectToCourse(
      getDb(),
      access,
      text(form, "courseId") ?? "",
      text(form, "subjectId") ?? "",
    );
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.subjectLinked);
}

export async function unlinkSubjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await unlinkSubjectFromCourse(
      getDb(),
      access,
      text(form, "courseId") ?? "",
      text(form, "subjectId") ?? "",
    );
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(m.subjectUnlinked);
}

export async function createBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  const read = readSlots(form);
  if (read.failure) return read.failure;
  try {
    await createBatch(getDb(), access, {
      courseId: text(form, "courseId") ?? "",
      name: text(form, "name") ?? "",
      capacity: optionalNumber(form, "capacity"),
      slots: read.slots,
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.batchSaved);
}

export async function updateBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  const read = readSlots(form);
  if (read.failure) return read.failure;
  const capacity = optionalNumber(form, "capacity");
  try {
    await updateBatch(getDb(), access, text(form, "batchId") ?? "", {
      name: text(form, "name") ?? "",
      // An empty seats field on the edit screen means "no limit".
      capacity: capacity === undefined ? null : capacity,
      slots: read.slots,
    });
  } catch (error) {
    return academicsFailureState(error, form);
  }
  refresh();
  return successState(m.batchSaved);
}

export async function archiveBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await archiveBatch(getDb(), access, text(form, "batchId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(common.archivedDone);
}

export async function restoreBatchAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await restoreBatch(getDb(), access, text(form, "batchId") ?? "");
  } catch (error) {
    return academicsFailureState(error);
  }
  refresh();
  return successState(common.restoredDone);
}
