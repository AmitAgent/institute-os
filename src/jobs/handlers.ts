import "server-only";
import { getEmail } from "@/integrations/email";
import { absenceHandler } from "@/modules/notifications/absence-job";
import { coverHandler } from "@/modules/notifications/cover-job";
import { learningNoteHandler } from "@/modules/notifications/learning-note-job";
import { parentUpdateHandler } from "@/modules/notifications/parent-update-job";
import { receiptHandler } from "@/modules/notifications/receipt-job";
import { resultHandler } from "@/modules/notifications/result-job";
import { reminderHandler } from "@/modules/notifications/reminders";
import { whatsAppFor } from "@/modules/service-accounts/providers";
import type { JobHandlers } from "./runner";

/**
 * Which handler runs each `event.channel` (Phases 25 and 26). A job with no handler here gives up as
 * `no_handler` rather than looping.
 */
export function jobHandlers(): JobHandlers {
  const providers = { whatsapp: whatsAppFor, email: getEmail() };
  return {
    "receipt.whatsapp": receiptHandler(providers),
    "receipt.email": receiptHandler(providers),
    "reminder.whatsapp": reminderHandler(providers),
    "reminder.email": reminderHandler(providers),
    "absence.whatsapp": absenceHandler(providers),
    "absence.email": absenceHandler(providers),
    "absence_corrected.whatsapp": absenceHandler(providers),
    "absence_corrected.email": absenceHandler(providers),
    "result.whatsapp": resultHandler(providers),
    "result.email": resultHandler(providers),
    "result_corrected.whatsapp": resultHandler(providers),
    "result_corrected.email": resultHandler(providers),
    "class_cover.whatsapp": coverHandler(providers),
    "class_cover.email": coverHandler(providers),
    "learning_note.whatsapp": learningNoteHandler(providers),
    "learning_note.email": learningNoteHandler(providers),
    "parent_update.whatsapp": parentUpdateHandler(providers),
    "parent_update.email": parentUpdateHandler(providers),
  };
}
