"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  endStaffAssignment,
  endTeacherAssignment,
  type TeacherAssignmentInput,
} from "@/modules/staff";
import { staffFailureState } from "./failure";

/**
 * Assignment actions (Phase 14B.2). Thin on purpose: the permission first, then plain text from the form to the
 * services, which check the permission, the branch scope and the dates again. The branch, program and course always
 * come from the chosen branch-program pair, section or batch; the institute and the person come from the session.
 */
const m = messages.staff;

export async function assignStaffPairAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await assignStaffToBranchProgram(getDb(), access, {
      staffId: formText(form, "staffId") ?? "",
      branchProgramId: formText(form, "branchProgramId") ?? "",
      startsOn: formText(form, "startsOn") ?? "",
      endsOn: formText(form, "endsOn") ?? "",
    });
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.pairAssigned);
}

export async function endStaffAssignmentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("staff.manage");
  try {
    await endStaffAssignment(
      getDb(),
      access,
      formText(form, "assignmentId") ?? "",
      { endsOn: formText(form, "endsOn") ?? "" },
    );
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.assignmentEnded);
}

export async function assignTeacherAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await assignTeacher(getDb(), access, {
      staffId: formText(form, "staffId") ?? "",
      kind: (formText(form, "kind") ?? "") as TeacherAssignmentInput["kind"],
      sectionId: formText(form, "sectionId") ?? "",
      batchId: formText(form, "batchId") ?? "",
      subjectId: formText(form, "subjectId") ?? "",
      startsOn: formText(form, "startsOn") ?? "",
      endsOn: formText(form, "endsOn") ?? "",
    });
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.teacherAssigned);
}

export async function endTeacherAssignmentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("academics.manage");
  try {
    await endTeacherAssignment(
      getDb(),
      access,
      formText(form, "assignmentId") ?? "",
      { endsOn: formText(form, "endsOn") ?? "" },
    );
  } catch (error) {
    return staffFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.assignmentEnded);
}
