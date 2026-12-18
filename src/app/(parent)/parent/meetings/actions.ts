"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { meetingFailure } from "@/modules/meetings/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { bookMyMeeting, cancelMyMeeting } from "@/modules/parent-portal";
import { formText } from "@/modules/students/form-data";

/** A parent's own meeting bookings (Phase 51). The services work out the guardian and their children on the server. */
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const m = messages.meetings;

export async function bookMyMeetingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.parent.access");
  try {
    await bookMyMeeting(getDb(), access, {
      sittingId: text(form, "sittingId"),
      startsAt: text(form, "startsAt"),
      studentId: text(form, "studentId"),
    });
  } catch (error) {
    return meetingFailure(error, form);
  }
  revalidatePath("/parent/meetings");
  return successState(m.bookedOk);
}

export async function cancelMyMeetingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("portal.parent.access");
  try {
    await cancelMyMeeting(getDb(), access, text(form, "bookingId"));
  } catch (error) {
    return meetingFailure(error, form);
  }
  revalidatePath("/parent/meetings");
  return successState(m.bookingCancelled);
}
