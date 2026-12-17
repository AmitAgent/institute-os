"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  correctAttendanceMark,
  sendAbsenceAlerts,
  openAttendanceSession,
  parseGroupKey,
  saveAttendanceDraft,
  submitAttendanceSession,
  type CorrectionInput,
} from "@/modules/attendance";
import { marksFromForm } from "@/modules/attendance/form";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { attendanceFailureState } from "./failure";

/**
 * Attendance actions (Phase 20A.2). Thin on purpose: the permission first, then plain text from the form to the
 * services, which check the teacher's scope, the roster and the session state again. The institute and the person
 * come from the session, never from the form.
 */
const m = messages.attendance;

export async function openSessionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("attendance.manage");
  let id: string;
  try {
    const group = parseGroupKey(formText(form, "group") ?? "");
    if (!group) {
      return {
        status: "error",
        message: m.chooseGroup,
        fieldErrors: { group: m.chooseGroup },
        values: {
          date: formText(form, "date") ?? "",
          label: formText(form, "label") ?? "",
        },
      };
    }
    ({ id } = await openAttendanceSession(getDb(), access, {
      group,
      date: formText(form, "date") ?? "",
      label: formText(form, "label") ?? "",
    }));
  } catch (error) {
    return attendanceFailureState(error, form);
  }
  redirect(`/admin/attendance/sessions/${id}`);
}

export async function saveMarksAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("attendance.manage");
  const sessionId = formText(form, "sessionId") ?? "";
  const submit = formText(form, "intent") === "submit";
  try {
    const marks = marksFromForm(form);
    if (submit) {
      await submitAttendanceSession(getDb(), access, sessionId, marks);
    } else {
      await saveAttendanceDraft(getDb(), access, sessionId, marks);
    }
  } catch (error) {
    return attendanceFailureState(error, form);
  }
  revalidatePath("/admin/attendance", "layout");
  return successState(submit ? m.submitted : m.draftSaved);
}

export async function correctMarkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("attendance.correct");
  try {
    await correctAttendanceMark(getDb(), access, {
      recordId: formText(form, "recordId") ?? "",
      status: (formText(form, "status") ?? "") as CorrectionInput["status"],
      reason: formText(form, "reason") ?? "",
    });
  } catch (error) {
    return attendanceFailureState(error, form);
  }
  revalidatePath("/admin/attendance", "layout");
  return successState(m.corrected);
}

/** Phase 39: queue the absence messages for a submitted register, or for one absent student. */
export async function sendAbsenceAlertsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("attendance.notify");
  const sessionId = formText(form, "sessionId") ?? "";
  const enrollmentId = formText(form, "enrollmentId") ?? undefined;
  let result;
  try {
    result = await sendAbsenceAlerts(getDb(), access, sessionId, {
      enrollmentId,
    });
  } catch (error) {
    return attendanceFailureState(error, form);
  }
  revalidatePath(`/admin/attendance/sessions/${sessionId}`);
  return successState(
    m.alertsQueued
      .replace("{queued}", String(result.queued))
      .replace("{already}", String(result.already))
      .replace("{skipped}", String(result.skipped)),
  );
}
