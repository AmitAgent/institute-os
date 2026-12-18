"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  addSitting,
  bookForFamily,
  cancelBookingForFamily,
  createPtmDay,
  recordMeetingOutcome,
  removeSitting,
  setPtmDayStatus,
  updatePtmDay,
  updateSitting,
} from "@/modules/meetings";
import { meetingFailure } from "@/modules/meetings/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/** Staff actions on parent–teacher meetings (Phase 51). The services re-check the permission and the branch. */
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const m = messages.meetings;

/** Runs the service and turns the outcome into a form message. The caller has checked the page permission. */
async function attempt(
  form: FormData,
  work: () => Promise<unknown>,
  message: string,
): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    return meetingFailure(error, form);
  }
  revalidatePath("/admin/meetings", "layout");
  return successState(message);
}

export async function createDayAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  let id: string;
  try {
    ({ id } = await createPtmDay(getDb(), access, {
      branchId: text(form, "branchId"),
      title: text(form, "title"),
      heldOn: text(form, "heldOn"),
      slotMinutes: text(form, "slotMinutes"),
      note: text(form, "note"),
    }));
  } catch (error) {
    return meetingFailure(error, form);
  }
  revalidatePath("/admin/meetings", "layout");
  redirect(`/admin/meetings/${id}`);
}

export async function updateDayAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () =>
      updatePtmDay(getDb(), access, {
        dayId: text(form, "dayId"),
        title: text(form, "title"),
        heldOn: text(form, "heldOn"),
        slotMinutes: text(form, "slotMinutes"),
        note: text(form, "note"),
      }),
    m.saved,
  );
}

export async function setDayStatusAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () =>
      setPtmDayStatus(getDb(), access, {
        dayId: text(form, "dayId"),
        status: text(form, "status"),
      }),
    m.statusChanged,
  );
}

export async function addSittingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () =>
      addSitting(getDb(), access, {
        dayId: text(form, "dayId"),
        staffId: text(form, "staffId"),
        startsAt: text(form, "startsAt"),
        endsAt: text(form, "endsAt"),
        room: text(form, "room"),
        openToAll: text(form, "openToAll"),
      }),
    m.added,
  );
}

export async function updateSittingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () =>
      updateSitting(getDb(), access, {
        sittingId: text(form, "sittingId"),
        startsAt: text(form, "startsAt"),
        endsAt: text(form, "endsAt"),
        room: text(form, "room"),
        openToAll: text(form, "openToAll"),
      }),
    m.saved,
  );
}

export async function removeSittingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () => removeSitting(getDb(), access, text(form, "sittingId")),
    m.removed,
  );
}

export async function bookForFamilyAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  const [sittingId = "", startsAt = ""] = text(form, "slot").split("|");
  return attempt(
    form,
    () =>
      bookForFamily(getDb(), access, {
        sittingId,
        startsAt,
        studentId: text(form, "studentId"),
      }),
    m.bookedOk,
  );
}

export async function cancelBookingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.manage");
  return attempt(
    form,
    () => cancelBookingForFamily(getDb(), access, text(form, "bookingId")),
    m.bookingCancelled,
  );
}

export async function recordOutcomeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("ptm.attend");
  return attempt(
    form,
    () =>
      recordMeetingOutcome(getDb(), access, {
        bookingId: text(form, "bookingId"),
        outcome: text(form, "outcome"),
        note: text(form, "note"),
      }),
    m.saved,
  );
}
