"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  refuseWhileBlocked,
  requirePermission,
} from "@/modules/identity-access/context";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import {
  archiveLeaveType,
  assignSubstitute,
  cancelLeave,
  CoverNoticeError,
  createLeaveType,
  setLeaveTypePaid,
  decideLeave,
  LeaveError,
  markStaffAttendance,
  requestLeave,
  sendCoverNotices,
} from "@/modules/staff";
import { formText } from "@/modules/students/form-data";
import { safeErrorSummary } from "@/modules/admissions/safe-log";

/**
 * Leave, substitute and staff attendance actions (Phase 44). The permission first, then plain text to the services,
 * which check `leave.request`, `leave.decide` or `staff_attendance.mark`, the branch and the dates. Nothing here logs
 * except an unexpected error's kind.
 */
const m = messages.leave;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

function failure(error: unknown, form: FormData): FormState {
  if (error instanceof ZodError || error instanceof AccessDeniedError)
    return failureState(error, form);
  const values: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") values[k] = v;
  if (error instanceof LeaveError || error instanceof CoverNoticeError)
    return { status: "error", message: error.message, fieldErrors: {}, values };
  console.error("[leave] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}
const done = (message: string) => {
  revalidatePath("/admin/leave", "layout");
  return successState(message);
};

export async function requestLeaveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.request");
  try {
    await requestLeave(getDb(), access, {
      staffId: text(form, "staffId"),
      typeId: text(form, "typeId"),
      startsOn: text(form, "startsOn"),
      endsOn: text(form, "endsOn"),
      halfDay: form.get("halfDay") === "on",
      reason: text(form, "reason"),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.asked);
}

export async function decideLeaveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  try {
    await decideLeave(getDb(), access, {
      leaveId: text(form, "leaveId"),
      decision: text(form, "decision") === "approve" ? "approve" : "reject",
      note: text(form, "note"),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.decided);
}

export async function cancelLeaveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.request");
  try {
    await cancelLeave(getDb(), access, text(form, "leaveId"));
  } catch (error) {
    return failure(error, form);
  }
  return done(m.cancelled);
}

export async function createLeaveTypeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  await refuseWhileBlocked();
  try {
    await createLeaveType(getDb(), access, {
      name: text(form, "name"),
      yearlyAllowanceDays: text(form, "allowance"),
      paid: form.get("paid") !== null,
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.addType);
}

export async function setLeaveTypePaidAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  await refuseWhileBlocked();
  const paid = text(form, "paid") === "yes";
  try {
    await setLeaveTypePaid(getDb(), access, {
      typeId: text(form, "typeId"),
      paid,
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(paid ? m.makePaid : m.makeUnpaid);
}

export async function archiveLeaveTypeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  await refuseWhileBlocked();
  try {
    await archiveLeaveType(getDb(), access, text(form, "typeId"));
  } catch (error) {
    return failure(error, form);
  }
  return done(m.archiveType);
}

export async function assignSubstituteAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  try {
    await assignSubstitute(getDb(), access, {
      leaveId: text(form, "leaveId"),
      groupKey: text(form, "groupKey"),
      substituteStaffId: text(form, "substituteStaffId"),
      startsOn: text(form, "startsOn"),
      endsOn: text(form, "endsOn"),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.assigned);
}

export async function markStaffAttendanceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  // One's own mark for today carries no staff id.
  const access = await requirePermission(
    text(form, "staffId") ? "staff_attendance.mark" : "leave.request",
  );
  try {
    await markStaffAttendance(getDb(), access, {
      staffId: text(form, "staffId"),
      day: text(form, "day"),
      status: text(form, "status") as "present",
      note: text(form, "note"),
    });
  } catch (error) {
    return failure(error, form);
  }
  return done(m.save);
}

/** "Tell parents" for one substitute assignment (Phase 50): queues class cover messages. */
export async function tellParentsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("leave.decide");
  let result;
  try {
    result = await sendCoverNotices(
      getDb(),
      access,
      text(form, "assignmentId"),
    );
  } catch (error) {
    return failure(error, form);
  }
  return done(
    fill(m.toldParents, {
      queued: result.queued,
      skipped: result.skipped,
      already: result.already,
    }),
  );
}
