"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
} from "@/lib/db/schema/notifications";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  OptOutError,
  recordOptOut,
  saveNotificationSettings,
  withdrawOptOut,
  type Switches,
} from "@/modules/notifications/settings";
import {
  saveReminderTiming,
  setRemindersApproved,
} from "@/modules/notifications/reminders";
import { failureState } from "@/modules/organisation/action-errors";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";

/**
 * Message centre actions (Phase 26A). Thin: the permission first, then plain values to the services, which check it
 * again. The institute and the person come from the session, never the form. Nothing here logs.
 */
const m = messages.messageCentre;

const optOutFailure = (error: unknown, form: FormData): FormState =>
  error instanceof OptOutError
    ? {
        status: "error",
        message: m.optOutErrors[error.reason],
        fieldErrors: {},
        values: {},
      }
    : failureState(error, form);

export async function saveSettingsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.manage");
  const switches = Object.fromEntries(
    NOTIFICATION_EVENTS.map((event) => [
      event,
      Object.fromEntries(
        NOTIFICATION_CHANNELS.map((channel) => [
          channel,
          form.get(`sw.${event}.${channel}`) === "on",
        ]),
      ),
    ]),
  ) as Switches;
  try {
    await saveNotificationSettings(getDb(), access, {
      quietHoursStart: formText(form, "quietHoursStart") ?? "",
      quietHoursEnd: formText(form, "quietHoursEnd") ?? "",
      absenceMode: (formText(form, "absenceMode") ?? "off") as "off",
      switches,
    });
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin/messages");
  return successState(m.settingsSaved);
}

export async function recordOptOutAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.manage");
  const guardianId = formText(form, "guardianId") ?? "";
  try {
    await recordOptOut(getDb(), access, {
      guardianId,
      channel: (formText(form, "channel") ?? "") as "all",
      reason: formText(form, "reason") ?? "",
    });
  } catch (error) {
    return optOutFailure(error, form);
  }
  revalidatePath(`/admin/guardians/${guardianId}`);
  revalidatePath("/admin/messages");
  return successState(m.optOutRecorded);
}

export async function withdrawOptOutAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.manage");
  try {
    await withdrawOptOut(getDb(), access, formText(form, "optOutId") ?? "");
  } catch (error) {
    return optOutFailure(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.withdrawn);
}

export async function setRemindersApprovedAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.manage");
  try {
    await setRemindersApproved(
      getDb(),
      access,
      formText(form, "approved") === "yes",
    );
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin/messages");
  return successState(m.remindersSaved);
}

export async function saveReminderTimingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("messages.manage");
  try {
    await saveReminderTiming(getDb(), access, {
      every: formText(form, "every") ?? "",
      firstAfterDays: formText(form, "firstAfterDays") ?? "",
    });
  } catch (error) {
    return failureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(m.remindersSaved);
}
